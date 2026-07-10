const PCM_BYTES_PER_SAMPLE: u64 = 2;
const PCM_SAMPLE_RATE_HZ: u64 = 16_000;

pub fn pcm_duration_ms_from_bytes(bytes: u64) -> u64 {
    (bytes / PCM_BYTES_PER_SAMPLE) * 1000 / PCM_SAMPLE_RATE_HZ
}

pub fn pcm_duration_ms(pcm: &[u8]) -> u64 {
    pcm_duration_ms_from_bytes(pcm.len() as u64)
}

/// Splits raw 16 kHz 16-bit mono PCM into chunks of at most `max_chunk_duration_ms`.
/// `0` = no splitting (single chunk). Splits on sample boundaries so each chunk
/// stays byte-aligned for WAV encoding.
pub fn split_pcm_by_duration(pcm: &[u8], max_chunk_duration_ms: u64) -> Vec<&[u8]> {
    if max_chunk_duration_ms == 0 {
        return vec![pcm];
    }
    let bytes_per_chunk = (PCM_SAMPLE_RATE_HZ * max_chunk_duration_ms / 1000) as usize
        * PCM_BYTES_PER_SAMPLE as usize;
    if bytes_per_chunk == 0 || pcm.len() <= bytes_per_chunk {
        return vec![pcm];
    }
    pcm.chunks(bytes_per_chunk).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_second_of_16k_i16_pcm_is_1000ms() {
        assert_eq!(pcm_duration_ms(&vec![0u8; 32_000]), 1000);
        assert_eq!(pcm_duration_ms_from_bytes(32_000), 1000);
    }

    #[test]
    fn odd_trailing_byte_is_floored() {
        assert_eq!(
            pcm_duration_ms(&vec![0u8; 33]),
            pcm_duration_ms(&vec![0u8; 32])
        );
    }

    #[test]
    fn split_zero_limit_keeps_single_chunk() {
        let pcm = vec![0u8; 96_000];
        assert_eq!(split_pcm_by_duration(&pcm, 0), vec![pcm.as_slice()]);
    }

    #[test]
    fn split_uses_sample_boundaries() {
        let pcm = vec![0u8; 32_000 * 65];
        let chunks = split_pcm_by_duration(&pcm, 30_000);

        assert_eq!(chunks.len(), 3);
        assert_eq!(chunks[0].len(), 32_000 * 30);
        assert_eq!(chunks[1].len(), 32_000 * 30);
        assert_eq!(chunks[2].len(), 32_000 * 5);
    }
}
