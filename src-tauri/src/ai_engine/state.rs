//! Shared state for the AI engine — thread-safe container that tracks running
//! task cancellations, assigns sequential task IDs, and enforces per-instance
//! concurrency limits.
//!
//! [`AiEngineState`] is the main public type (used as Tauri managed state).
//! Internally it holds:
//! * A `HashMap` of cancellation tokens (`Arc<AtomicBool>`) keyed by task ID.
//! * A `HashMap` of [`InstanceLimiter`]s keyed by instance ID — each limiter
//!   combines a [`Semaphore`] for concurrent request capping and a
//!   `next_allowed_at` timestamp for rate-limit retry-after backoff.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::{Mutex, Semaphore};

#[derive(Clone)]
pub struct AiEngineState {
    inner: Arc<AiEngineStateInner>,
}

struct AiEngineStateInner {
    task_counter: AtomicU64,
    task_cancellations: Mutex<HashMap<String, Arc<AtomicBool>>>,
    instance_limiters: Mutex<HashMap<String, Arc<InstanceLimiter>>>,
}

pub(crate) struct InstanceLimiter {
    pub semaphore: Arc<Semaphore>,
    next_allowed_at: Mutex<Option<Instant>>,
}

impl InstanceLimiter {
    pub fn new() -> Self {
        Self {
            semaphore: Arc::new(Semaphore::new(1)),
            next_allowed_at: Mutex::new(None),
        }
    }

    pub async fn wait_for_window(&self) {
        loop {
            // ponytail: Instant is Copy — snapshot under lock, release immediately
            let deadline = *self.next_allowed_at.lock().await;
            match deadline.and_then(|d| d.checked_duration_since(Instant::now())) {
                Some(duration) => tokio::time::sleep(duration).await,
                None => return,
            }
        }
    }

    pub async fn set_retry_after(&self, retry_after_secs: u64) {
        let mut guard = self.next_allowed_at.lock().await;
        let deadline = Instant::now() + Duration::from_secs(retry_after_secs.max(1));
        // Option::max keeps the later deadline — same as manual "keep existing if greater"
        *guard = (*guard).max(Some(deadline));
    }
}

impl Default for AiEngineState {
    fn default() -> Self {
        Self::new()
    }
}

impl AiEngineState {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(AiEngineStateInner {
                task_counter: AtomicU64::new(0),
                task_cancellations: Mutex::new(HashMap::new()),
                instance_limiters: Mutex::new(HashMap::new()),
            }),
        }
    }

    pub async fn register_task(&self, task_id: String) -> Arc<AtomicBool> {
        let token = Arc::new(AtomicBool::new(false));
        self.inner
            .task_cancellations
            .lock()
            .await
            .insert(task_id, token.clone());
        token
    }

    pub async fn cancel_task(&self, task_id: &str) {
        if let Some(token) = self
            .inner
            .task_cancellations
            .lock()
            .await
            .get(task_id)
            .cloned()
        {
            token.store(true, Ordering::Relaxed);
        }
    }

    pub async fn remove_task(&self, task_id: &str) {
        self.inner.task_cancellations.lock().await.remove(task_id);
    }

    pub(crate) async fn get_instance_limiter(&self, instance_key: &str) -> Arc<InstanceLimiter> {
        let mut guard = self.inner.instance_limiters.lock().await;
        if let Some(existing) = guard.get(instance_key) {
            return existing.clone();
        }

        let created = Arc::new(InstanceLimiter::new());
        guard.insert(instance_key.to_string(), created.clone());
        created
    }

    pub fn next_task_id(&self) -> String {
        let seq = self.inner.task_counter.fetch_add(1, Ordering::Relaxed) + 1;
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        format!("ai-{ts}-{seq}")
    }
}
