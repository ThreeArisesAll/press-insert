//! Bounded boundary for complete synchronous storage jobs, not individual SQL.
use crate::error::PressInsertError;
const MAX_STORAGE_JOBS: usize = 4;
static STORAGE_JOBS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(MAX_STORAGE_JOBS);

pub(crate) async fn run_storage_task<T: Send + 'static>(
    operation: impl FnOnce() -> Result<T, PressInsertError> + Send + 'static,
) -> Result<T, PressInsertError> {
    let permit = STORAGE_JOBS
        .acquire()
        .await
        .map_err(|_| PressInsertError::Internal("Storage executor is closed".into()))?;
    tokio::task::spawn_blocking(move || {
        // An already started job owns its permit even if the IPC future is dropped.
        // Ordinary abort cannot cancel file publication or a running transaction.
        let _permit = permit;
        operation()
    })
    .await
    .map_err(|error| PressInsertError::Internal(format!("Storage task failed: {error}")))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    };
    use std::time::{Duration, Instant};

    #[tokio::test(flavor = "current_thread")]
    async fn single_worker_remains_responsive_under_bounded_storage_contention() {
        let active = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let mut jobs = Vec::new();
        for _ in 0..12 {
            let active = active.clone();
            let peak = peak.clone();
            jobs.push(tokio::spawn(run_storage_task(move || {
                let count = active.fetch_add(1, Ordering::SeqCst) + 1;
                peak.fetch_max(count, Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(80));
                active.fetch_sub(1, Ordering::SeqCst);
                Ok(())
            })));
        }
        let start = Instant::now();
        let mut max_delay = Duration::ZERO;
        for _ in 0..10 {
            let tick = Instant::now();
            tokio::time::sleep(Duration::from_millis(5)).await;
            max_delay = max_delay.max(tick.elapsed());
        }
        assert!(start.elapsed() < Duration::from_millis(200));
        for job in jobs {
            job.await.unwrap().unwrap();
        }
        assert!(peak.load(Ordering::SeqCst) <= MAX_STORAGE_JOBS);
        let error =
            run_storage_task::<()>(|| Err(PressInsertError::Internal("test failure".into())))
                .await
                .unwrap_err();
        assert!(error.to_string().contains("test failure"));
        eprintln!(
            "single worker probe max delay: {max_delay:?}; peak storage jobs: {}",
            peak.load(Ordering::SeqCst)
        );
    }
    #[tokio::test(flavor = "current_thread")]
    async fn real_file_database_lock_wait_does_not_delay_the_async_probe() {
        async fn measure(offload: bool) -> Duration {
            let dir = tempfile::tempdir().unwrap();
            let mut connections =
                crate::database::db::test_file_databases(&dir.path().join("locked.sqlite"), 2);
            let holder = connections.remove(0);
            let writer = connections.remove(0);
            let (ready_tx, ready_rx) = tokio::sync::oneshot::channel();
            let held = std::thread::spawn(move || {
                holder.conn.execute_batch("BEGIN IMMEDIATE").unwrap();
                ready_tx.send(()).unwrap();
                std::thread::sleep(Duration::from_millis(250));
                holder.conn.execute_batch("COMMIT").unwrap();
            });
            ready_rx.await.unwrap();
            let operation = move || {
                writer
                    .create_library(
                        crate::database::CreateLibraryInput {
                            name: "Concurrent library".into(),
                            library_type: crate::database::LibraryType::Custom,
                        },
                        false,
                    )
                    .map_err(PressInsertError::from)
            };
            let job = tokio::spawn(async move {
                if offload {
                    run_storage_task(operation).await
                } else {
                    operation()
                }
            });
            let start = Instant::now();
            tokio::time::sleep(Duration::from_millis(5)).await;
            let delay = start.elapsed();
            job.await.unwrap().unwrap();
            held.join().unwrap();
            delay
        }
        let inline = measure(false).await;
        let offloaded = measure(true).await;
        eprintln!(
            "file database lock probe delay: inline={inline:?}, bounded blocking={offloaded:?}"
        );
        assert!(inline >= Duration::from_millis(200));
        assert!(offloaded < Duration::from_millis(150));
    }
}
