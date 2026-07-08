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
let orderedSubscribersCache: Subscriber[] = [];
let subscribersOrderDirty = true;

const getOrderedSubscribers = (): Subscriber[] => {
  if (!subscribersOrderDirty) {
    return orderedSubscribersCache;
  }

  orderedSubscribersCache = Array.from(subscribers.values()).sort((a, b) => {
    if (a.priority !== b.priority) {
      return b.priority - a.priority;
    }
    return a.subscribeOrder - b.subscribeOrder;
  });
  subscribersOrderDirty = false;

  return orderedSubscribersCache;
};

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
  subscribersOrderDirty = true;
  ensureListenerAttached();

  return () => {
    subscribers.delete(id);
    subscribersOrderDirty = true;
    orderedSubscribersCache = [];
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
