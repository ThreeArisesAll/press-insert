import { useEffect, useRef } from "react";

export interface UseGlobalKeydownOptions {
  enabled?: boolean;
  priority?: number;
}

type GlobalKeydownHandler = (event: KeyboardEvent) => void;

interface Subscriber {
  priority: number;
  handler: GlobalKeydownHandler;
  subscribeOrder: number;
}

const IS_BROWSER = typeof window !== "undefined";

const stoppedEvents = new WeakMap<KeyboardEvent, boolean>();

const subscribers = new Map<number, Subscriber>();
let nextSubscriberId = 1;
let isListenerAttached = false;

// ponytail: no sort cache — ~8 subscribers at typing speed, sort is microseconds
const getOrderedSubscribers = (): Subscriber[] =>
  Array.from(subscribers.values()).sort((a, b) => b.priority - a.priority || a.subscribeOrder - b.subscribeOrder);

const isDispatchStopped = (event: KeyboardEvent): boolean => {
  return stoppedEvents.get(event) === true || event.cancelBubble;
};

const dispatchKeydown = (event: KeyboardEvent) => {
  for (const subscriber of getOrderedSubscribers()) {
    try {
      subscriber.handler(event);
    } catch (error) {
      console.error("[useGlobalKeydown] Error in keydown subscriber:", error);
    }
    if (isDispatchStopped(event)) {
      return;
    }
  }
};

const ensureListenerAttached = () => {
  if (isListenerAttached || !IS_BROWSER) {
    return;
  }

  window.addEventListener("keydown", dispatchKeydown);
  isListenerAttached = true;
};

const maybeDetachListener = () => {
  if (!isListenerAttached || subscribers.size > 0 || !IS_BROWSER) {
    return;
  }

  window.removeEventListener("keydown", dispatchKeydown);
  isListenerAttached = false;
};

const subscribeGlobalKeydown = (handler: GlobalKeydownHandler, priority: number): (() => void) => {
  const id = nextSubscriberId++;
  subscribers.set(id, { priority, handler, subscribeOrder: id });
  ensureListenerAttached();

  return () => {
    subscribers.delete(id);
    maybeDetachListener();
  };
};

export const stopGlobalKeydownDispatch = (event: KeyboardEvent): void => {
  stoppedEvents.set(event, true);
};

export const useGlobalKeydown = (handler: GlobalKeydownHandler, options: UseGlobalKeydownOptions = {}) => {
  const { enabled = true, priority = 0 } = options;
  const handlerRef = useRef(handler);

  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const unsubscribe = subscribeGlobalKeydown((event) => {
      handlerRef.current(event);
    }, priority);

    return unsubscribe;
  }, [enabled, priority]);
};
