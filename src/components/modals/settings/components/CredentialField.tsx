import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../../../../components/Icon";
import { readCredential, setCredential } from "../../../../api";
import { STYLES } from "../constants";
import { SettingRow } from "./shared";

const ICON_BTN_CLASS =
  "inline-flex items-center justify-center w-8 h-8 rounded-sm bg-surface-variant text-foreground shrink-0 transition-colors duration-200 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-40 perfect-flat";

export interface CredentialFieldProps {
  label: string;
  account: string;
  provider: string;
  placeholder?: string;
  mono?: boolean;
  mask?: boolean;
  trailing?: ReactNode;
  contentClassName?: string;
}

export interface CredentialSaveQueue {
  current: Promise<void>;
}

export function queueCredentialSave(queue: CredentialSaveQueue, account: string, value: string, provider: string) {
  const task = queue.current.catch(() => undefined).then(() => setCredential(account, value, provider));
  queue.current = task;
  return task;
}

export function flushPendingCredential(
  queue: CredentialSaveQueue,
  account: string,
  value: string,
  provider: string,
  loaded: boolean,
  dirty: boolean,
) {
  if (!loaded || !dirty) return undefined;
  return queueCredentialSave(queue, account, value, provider).catch((error) => {
    console.error("[settings] failed to save credential on close", account, error);
  });
}

export function CredentialField({
  label,
  account,
  provider,
  placeholder,
  mono,
  mask,
  trailing,
  contentClassName = "justify-end",
}: CredentialFieldProps) {
  const { t } = useTranslation();
  const [value, setValue] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [readError, setReadError] = useState(false);
  const debounceRef = useRef<number | null>(null);
  const valueRef = useRef("");
  const loadedRef = useRef(false);
  const dirtyRef = useRef(false);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    loadedRef.current = false;
    setDirty(false);
    dirtyRef.current = false;
    setReadError(false);
    setValue("");
    valueRef.current = "";
    readCredential(account, provider)
      .then((v) => {
        if (cancelled) return;
        const next = v ?? "";
        setValue(next);
        valueRef.current = next;
        setLoaded(true);
        loadedRef.current = true;
      })
      .catch((error) => {
        if (cancelled) return;
        console.error("[settings] failed to read credential", account, error);
        setLoaded(true);
        setReadError(true);
      });
    return () => {
      cancelled = true;
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      void flushPendingCredential(
        saveQueueRef,
        account,
        valueRef.current,
        provider,
        loadedRef.current,
        dirtyRef.current,
      );
    };
  }, [account, provider]);

  // ponytail: callers pre-check loaded/dirty, so save has no guard
  const save = async (v: string) => {
    try {
      await queueCredentialSave(saveQueueRef, account, v, provider);
      if (valueRef.current === v) {
        setDirty(false);
        dirtyRef.current = false;
      }
    } catch (error) {
      console.error("[settings] failed to save credential", account, error);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setValue(v);
    valueRef.current = v;
    if (!loaded) return;
    setDirty(true);
    dirtyRef.current = true;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      void save(v);
    }, 300);
  };

  const onBlur = () => {
    if (!loaded || !dirty) return;
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    save(value);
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
    <SettingRow label={label} contentClassName={contentClassName}>
      <div className="flex flex-col gap-2 w-full">
        <div className="flex gap-2 items-center w-full">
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
          {trailing}
          {mask && (
            <button
              onClick={() => setRevealed((r) => !r)}
              title={revealed ? t("common.hide") : t("common.show")}
              className={ICON_BTN_CLASS}
              disabled={disabled}
            >
              <Icon name="eye" size={12} />
            </button>
          )}
          <button onClick={onCopy} title={t("common.copy")} className={ICON_BTN_CLASS} disabled={!value || disabled}>
            <Icon name="copy" size={12} />
          </button>
          {readError && (
            <span className="text-xs text-destructive whitespace-nowrap">{t("settings.providers.readFailed")}</span>
          )}
        </div>
        {showInsecureAsrEndpointWarning && (
          <span className="text-xs text-destructive">{t("settings.providers.endpointMustUseHttps")}</span>
        )}
      </div>
    </SettingRow>
  );
}
