import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../../../../components/Icon";
import { readCredential, setCredential } from "../../../../lib/ipc";
import { emitSaved } from "../../../../lib/savedEvent";
import { STYLES } from "../constants";
import { SettingRow } from "./shared";

const ICON_BTN_CLASS =
  "inline-flex items-center justify-center w-8 h-8 rounded-sm bg-surface-variant text-foreground-variant shrink-0 transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-40 perfect-flat";

type CredentialFieldStatus = "idle" | "saving" | "saved" | "readError" | "saveError" | "copied" | "copyError";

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
  const [status, setStatus] = useState<CredentialFieldStatus>("idle");
  const debounceRef = useRef<number | null>(null);
  const statusRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setDirty(false);
    setStatus("idle");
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
        setStatus("readError");
      });
    return () => {
      cancelled = true;
    };
  }, [account]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (statusRef.current) clearTimeout(statusRef.current);
    };
  }, []);

  // Refactor: except for readError (persistent error, field unavailable indicator stays next to input), all
  // saving / saved / saveError / copied / copyError go to the top-right SavedToast via emitSaved.
  // Original inline text was too cramped and inconsistent with other pages' toast style.
  const showTemporaryStatus = (next: CredentialFieldStatus) => {
    if (next === "saving") {
      emitSaved("saving", t("common.saving"));
    } else if (next === "saved") {
      emitSaved("saved", t("common.saved"));
    } else if (next === "saveError") {
      emitSaved("failed", t("common.operationFailed"));
    } else if (next === "copied") {
      emitSaved("saved", t("common.copied"));
    } else if (next === "copyError") {
      emitSaved("failed", t("common.operationFailed"));
    }
    setStatus(next);
    if (statusRef.current) clearTimeout(statusRef.current);
    statusRef.current = window.setTimeout(() => setStatus("idle"), 1600);
  };

  const save = async (v: string, force = false) => {
    if (!loaded || (!dirty && !force)) return;
    setStatus("saving");
    emitSaved("saving", t("common.saving"));
    try {
      await setCredential(account, v);
      setDirty(false);
      showTemporaryStatus("saved");
    } catch (error) {
      console.error("[settings] failed to save credential", account, error);
      showTemporaryStatus("saveError");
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
      showTemporaryStatus("copied");
    } catch (error) {
      console.error("[settings] failed to copy credential", account, error);
      showTemporaryStatus("copyError");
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
              inform the user the field is unavailable;
              other transient states (saving / saved / saveError / copied / copyError) all go via
              emitSaved to the unified top-right toast, no longer taking up inline space. */}
          {status === "readError" && (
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
