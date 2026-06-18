import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../../../../components/Icon";
import { readCredential, setCredential } from "../../../../lib/ipc";
import { STYLES } from "../constants";
import { SettingRow } from "./shared";

const ICON_BTN_CLASS =
  "inline-flex items-center justify-center w-8 h-8 rounded-sm bg-surface-variant text-foreground-variant shrink-0 transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-40 perfect-flat";

export interface CredentialFieldProps {
  label: string;
  account: string;
  placeholder?: string;
  mono?: boolean;
  mask?: boolean;
  defaultValue?: string;
  trailing?: ReactNode;
}

export function CredentialField({
  label,
  account,
  placeholder,
  mono,
  mask,
  defaultValue,
  trailing,
}: CredentialFieldProps) {
  const { t } = useTranslation();
  const [value, setValue] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [readError, setReadError] = useState(false);
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setDirty(false);
    setReadError(false);
    setValue("");
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    readCredential(account)
      .then((v) => {
        if (cancelled) return;
        setValue(v ?? "");
        setLoaded(true);
      })
      .catch((error) => {
        if (cancelled) return;
        console.error("[settings] failed to read credential", account, error);
        setLoaded(true);
        setReadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [account]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const save = async (v: string, force = false) => {
    if (!loaded || (!dirty && !force)) return;
    try {
      await setCredential(account, v);
      setDirty(false);
    } catch (error) {
      console.error("[settings] failed to save credential", account, error);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setValue(v);
    if (!loaded) return;
    setDirty(true);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => save(v, true), 300);
  };

  const onBlur = () => {
    if (!loaded || !dirty) return;
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    save(value, true);
  };

  const fillDefault = async () => {
    if (!loaded || !defaultValue) return;
    setValue(defaultValue);
    setDirty(true);
    await save(defaultValue, true);
  };

  const onCopy = async () => {
    if (!value || !loaded) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(value);
    } catch (error) {
      console.error("[settings] failed to copy credential", account, error);
    }
  };

  const inputType = mask && !revealed ? "password" : "text";
  const disabled = !loaded;
  const showInsecureAsrEndpointWarning = account === "asr.endpoint" && value.trim().toLowerCase().startsWith("http://");

  return (
    <SettingRow label={label}>
      <div className="flex flex-col gap-1.5 w-full max-w-[420px]">
        <div className="flex gap-1.5 items-center w-full">
          <input
            type={inputType}
            value={value}
            placeholder={loaded ? placeholder : t("common.loading")}
            onChange={handleChange}
            onBlur={onBlur}
            disabled={disabled}
            aria-label={label}
            className={`${STYLES.aiInput} ${mono ? "font-mono" : ""}`}
          />
          {defaultValue && !value && loaded && (
            <button
              onClick={fillDefault}
              title={t("settings.providers.fillDefault")}
              className={ICON_BTN_CLASS}
              disabled={!loaded}
            >
              <Icon name="check" size={13} />
            </button>
          )}
          {trailing}
          {mask && (
            <button
              onClick={() => setRevealed((r) => !r)}
              title={revealed ? t("common.hide") : t("common.show")}
              className={ICON_BTN_CLASS}
              disabled={disabled}
            >
              <Icon name="eye" size={14} />
            </button>
          )}
          <button onClick={onCopy} title={t("common.copy")} className={ICON_BTN_CLASS} disabled={!value || disabled}>
            <Icon name="copy" size={14} />
          </button>
          {/* readError is a persistent error where the field cannot be read — leave the indicator in place to
              inform the user the field is unavailable. */}
          {readError && (
            <span className="text-xs text-destructive whitespace-nowrap">{t("settings.providers.readFailed")}</span>
          )}
        </div>
        {showInsecureAsrEndpointWarning && (
          <span className="text-xs text-destructive leading-snug">{t("settings.providers.endpointMustUseHttps")}</span>
        )}
      </div>
    </SettingRow>
  );
}
