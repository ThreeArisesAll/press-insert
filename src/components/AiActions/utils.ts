import { CONTENT_TYPE } from "../../constants/contentType";
import type { Content } from "../../types";
import { ERROR_CODE_TIMEOUT, ERROR_CODE_RATE_LIMIT, ERROR_CODE_AUTH, ERROR_CODE_CANCELLED } from "./constants";

export function getFriendlyErrorMessage(code: string, message: string): string {
  if (code === ERROR_CODE_TIMEOUT) {
    return "Request timed out. Please try again or increase the timeout in settings.";
  }
  if (code === ERROR_CODE_RATE_LIMIT) {
    return "Rate limit reached. Please try again later.";
  }
  if (code === ERROR_CODE_AUTH) {
    return "Authentication failed. Please check your API key and endpoint.";
  }
  if (code === ERROR_CODE_CANCELLED) {
    return "Request canceled.";
  }
  return message || "Request failed. Please try again.";
}

export function resolveSourceText(content: Content): string {
  if (content.content_type === CONTENT_TYPE.TEXT) {
    return content.text_value || "";
  }
  return content.note_text || "";
}
