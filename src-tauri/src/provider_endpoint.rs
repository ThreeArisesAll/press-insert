//! Protocol-neutral endpoint policy for credential-carrying provider requests.

/// Validate an HTTP(S) provider endpoint while preserving LAN self-hosting support.
pub(crate) fn validate_http_endpoint(raw: &str, label: &str) -> anyhow::Result<()> {
    validate_endpoint(raw, "http", "https", label)
}

/// Validate a WebSocket provider endpoint with the same host policy.
pub(crate) fn validate_websocket_endpoint(raw: &str, label: &str) -> anyhow::Result<()> {
    validate_endpoint(raw, "ws", "wss", label)
}

/// issue #609 F-01 endpoint policy.
///
/// Rules:
/// - Reject cloud metadata hosts, link-local addresses, CGNAT, unspecified, and broadcast addresses
/// - Allow loopback and RFC1918/ULA LAN endpoints over secure or insecure local transports
/// - Require secure transport for public hostnames and public literal addresses
/// - Judge IPv4-mapped IPv6 addresses by their embedded IPv4 address
///
/// This deliberately allows user-configured LAN services. DNS rebinding remains out of scope because
/// this policy validates the configured literal host before the request rather than resolved addresses.
fn validate_endpoint(
    raw: &str,
    insecure_scheme: &str,
    secure_scheme: &str,
    label: &str,
) -> anyhow::Result<()> {
    use std::net::IpAddr;

    let url = url::Url::parse(raw)
        .map_err(|error| anyhow::anyhow!("{label} is not a valid URL: {error}"))?;
    let scheme = url.scheme();
    if scheme != insecure_scheme && scheme != secure_scheme {
        anyhow::bail!("{label} must use {insecure_scheme} or {secure_scheme}");
    }

    let host = url
        .host_str()
        .ok_or_else(|| anyhow::anyhow!("{label} missing hostname"))?
        .to_ascii_lowercase();

    const METADATA_HOSTS: [&str; 2] = ["metadata.google.internal", "169.254.169.254"];
    if METADATA_HOSTS
        .iter()
        .any(|metadata_host| host.contains(metadata_host))
    {
        anyhow::bail!("{label} points to cloud metadata service, rejected: {host}");
    }

    let bare_host = host
        .strip_prefix('[')
        .and_then(|host| host.strip_suffix(']'))
        .unwrap_or(host.as_str());

    let Ok(ip) = bare_host.parse::<IpAddr>() else {
        if bare_host == "localhost" {
            return Ok(());
        }
        if scheme != secure_scheme {
            anyhow::bail!(
                "{label} must use {secure_scheme} (only localhost / LAN allows {insecure_scheme})"
            );
        }
        return Ok(());
    };

    let canonical = match ip {
        IpAddr::V6(ipv6) => ipv6.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(ip),
        ipv4 => ipv4,
    };
    let is_lan = match canonical {
        IpAddr::V4(ipv4) => ipv4_is_lan(ipv4),
        IpAddr::V6(ipv6) => ipv6_is_lan(ipv6),
    };
    if is_lan {
        return Ok(());
    }

    let is_blocked = match canonical {
        IpAddr::V4(ipv4) => ipv4_is_blocked(ipv4),
        IpAddr::V6(ipv6) => ipv6_is_blocked(ipv6),
    };
    if is_blocked {
        anyhow::bail!(
            "{label} points to reserved/dangerous address, rejected (SSRF prevention): {ip}"
        );
    }
    if scheme != secure_scheme {
        anyhow::bail!(
            "{label} must use {secure_scheme} (only localhost / LAN allows {insecure_scheme})"
        );
    }
    Ok(())
}

fn ipv4_is_lan(ip: std::net::Ipv4Addr) -> bool {
    ip.is_loopback() || ip.is_private()
}

fn ipv4_is_blocked(ip: std::net::Ipv4Addr) -> bool {
    let octets = ip.octets();
    let is_cgnat = octets[0] == 100 && (64..=127).contains(&octets[1]);
    ip.is_link_local() || ip.is_unspecified() || ip.is_broadcast() || is_cgnat
}

fn ipv6_is_lan(ip: std::net::Ipv6Addr) -> bool {
    let segments = ip.segments();
    let is_ula = (segments[0] & 0xfe00) == 0xfc00;
    ip.is_loopback() || is_ula
}

fn ipv6_is_blocked(ip: std::net::Ipv6Addr) -> bool {
    let segments = ip.segments();
    let is_link_local = (segments[0] & 0xffc0) == 0xfe80;
    ip.is_unspecified() || is_link_local
}

#[cfg(test)]
mod tests {
    use super::validate_http_endpoint;

    #[test]
    fn endpoint_errors_do_not_expose_url_credentials() {
        for endpoint in [
            "ftp://user:password@api.example.com/v1",
            "http://user:password@api.example.com/v1",
        ] {
            let message = validate_http_endpoint(endpoint, "provider endpoint")
                .unwrap_err()
                .to_string();
            assert!(!message.contains("user"));
            assert!(!message.contains("password"));
            assert!(!message.contains(endpoint));
        }
    }
}
