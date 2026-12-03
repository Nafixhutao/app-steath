//! Samples the node's own resource usage from the kernel: CPU from
//! `/proc/stat`, memory from `/proc/meminfo`, storage from `statvfs`. A bounded
//! in-memory ring buffer backs the history charts, so history is lost on restart.

use std::io::Read;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;

use crate::util::now_rfc3339;

const PROC_STAT: &str = "/proc/stat";
const PROC_MEM: &str = "/proc/meminfo";

/// One observation of the host. Memory and storage are whole MiB to match the
/// rest of the Agent contract, which measures Docker stats and Volumes in MiB.
#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub captured_at: String,
    pub cpu_percent: f32,
    pub memory_used_mb: i64,
    pub memory_total_mb: i64,
    pub storage_used_mb: i64,
    pub storage_total_mb: i64,
}

/// The latest sample plus bounded recent history for charts.
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub current: Sample,
    pub history: Vec<Sample>,
}

struct State {
    history: Vec<Sample>,
    prev_busy: u64,
    prev_idle: u64,
    have_prev: bool,
}

pub struct Collector {
    state: Mutex<State>,
    max: usize,
    interval: Duration,
    disk_path: String,
}

impl Collector {
    /// `interval` controls the sampling cadence, `max_history` the retained
    /// sample count, and `disk_path` the filesystem whose usage is reported.
    pub fn new(interval: Duration, max_history: usize, disk_path: &str) -> Self {
        let interval = if interval.is_zero() {
            Duration::from_secs(5)
        } else {
            interval
        };
        let max = if max_history == 0 { 60 } else { max_history };
        let disk_path = if disk_path.trim().is_empty() {
            "/".to_owned()
        } else {
            disk_path.to_owned()
        };

        Self {
            state: Mutex::new(State {
                history: Vec::new(),
                prev_busy: 0,
                prev_idle: 0,
                have_prev: false,
            }),
            max,
            interval,
            disk_path,
        }
    }

    /// Samples immediately and then on the configured interval until the task
    /// is cancelled by dropping its future.
    pub async fn run(self: Arc<Self>) {
        self.sample_once();

        let mut ticker = tokio::time::interval(self.interval);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        // The first tick completes immediately; the initial sample already ran.
        ticker.tick().await;
        loop {
            ticker.tick().await;
            self.sample_once();
        }
    }

    pub fn snapshot(&self) -> Snapshot {
        let state = self.state.lock().unwrap_or_else(|error| error.into_inner());
        Snapshot {
            current: state.history.last().cloned().unwrap_or_default(),
            history: state.history.clone(),
        }
    }

    pub fn sample_once(&self) {
        let captured_at = now_rfc3339();
        let (busy, idle) = read_cpu();

        let (memory_used_mb, memory_total_mb) = read_mem();
        let (storage_used_mb, storage_total_mb) = read_disk(&self.disk_path);

        let mut state = self.state.lock().unwrap_or_else(|error| error.into_inner());
        let mut sample = Sample {
            captured_at,
            cpu_percent: 0.0,
            memory_used_mb,
            memory_total_mb,
            storage_used_mb,
            storage_total_mb,
        };

        if state.have_prev {
            let total_delta = (busy + idle).saturating_sub(state.prev_busy + state.prev_idle);
            let busy_delta = busy.saturating_sub(state.prev_busy);
            if total_delta > 0 {
                sample.cpu_percent = round2(busy_delta as f64 / total_delta as f64 * 100.0) as f32;
            }
        }
        state.prev_busy = busy;
        state.prev_idle = idle;
        state.have_prev = true;

        state.history.push(sample);
        if state.history.len() > self.max {
            let excess = state.history.len() - self.max;
            state.history.drain(..excess);
        }
    }
}

fn round2(value: f64) -> f64 {
    (value * 100.0 + 0.5) as i64 as f64 / 100.0
}

fn read_cpu() -> (u64, u64) {
    match std::fs::File::open(PROC_STAT) {
        Ok(file) => parse_cpu(file),
        Err(_) => (0, 0),
    }
}

/// Sums the aggregate `cpu` line into busy and idle jiffies. Idle includes
/// iowait, so a busy wait on disk I/O is not reported as CPU pressure.
pub fn parse_cpu(mut reader: impl Read) -> (u64, u64) {
    let mut text = String::new();
    if reader.read_to_string(&mut text).is_err() {
        return (0, 0);
    }

    for line in text.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.len() < 5 || fields[0] != "cpu" {
            continue;
        }

        let mut values = Vec::with_capacity(fields.len() - 1);
        for field in &fields[1..] {
            match field.parse::<u64>() {
                Ok(value) => values.push(value),
                Err(_) => return (0, 0),
            }
        }

        let mut idle = values[3];
        if let Some(iowait) = values.get(4) {
            idle += iowait;
        }
        let mut busy = 0u64;
        for (index, value) in values.iter().enumerate() {
            if index == 3 || index == 4 {
                continue;
            }
            busy += value;
        }

        return (busy, idle);
    }

    (0, 0)
}

fn read_mem() -> (i64, i64) {
    match std::fs::File::open(PROC_MEM) {
        Ok(file) => parse_mem(file),
        Err(_) => (0, 0),
    }
}

/// `used = MemTotal - MemAvailable`. When the kernel omits MemAvailable,
/// MemFree is used instead.
pub fn parse_mem(mut reader: impl Read) -> (i64, i64) {
    let mut text = String::new();
    if reader.read_to_string(&mut text).is_err() {
        return (0, 0);
    }

    let mut total_kb = 0u64;
    let mut available_kb = 0u64;
    let mut free_kb = 0u64;
    for line in text.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.len() < 2 {
            continue;
        }
        let Ok(value) = fields[1].parse::<u64>() else {
            continue;
        };
        match fields[0] {
            "MemTotal:" => total_kb = value,
            "MemAvailable:" => available_kb = value,
            "MemFree:" => free_kb = value,
            _ => {}
        }
    }

    if total_kb == 0 {
        return (0, 0);
    }
    let available = if available_kb == 0 {
        free_kb
    } else {
        available_kb
    };
    let used_kb = total_kb.saturating_sub(available);
    ((used_kb / 1024) as i64, (total_kb / 1024) as i64)
}

fn read_disk(path: &str) -> (i64, i64) {
    #[cfg(unix)]
    {
        use std::ffi::CString;
        let Ok(c_path) = CString::new(path) else {
            return (0, 0);
        };
        // SAFETY: statvfs writes into the initialized struct; the path is a
        // valid NUL-terminated string for the duration of the call.
        unsafe {
            let mut stat: libc::statvfs = std::mem::zeroed();
            if libc::statvfs(c_path.as_ptr(), &mut stat) != 0 {
                return (0, 0);
            }
            let block_size = stat.f_bsize as i64;
            let total = stat.f_blocks as i64 * block_size;
            let free = stat.f_bavail as i64 * block_size;
            let used = if total > free { total - free } else { 0 };
            (used / (1024 * 1024), total / (1024 * 1024))
        }
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        (0, 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cpu_busy_and_idle() {
        let stat = "cpu  100 0 200 700 100 0 0 0 0 0\ncpu0 50 0 100 350 50 0 0 0 0 0\nintr 123\n";
        let (busy, idle) = parse_cpu(stat.as_bytes());
        assert_eq!(idle, 800);
        assert_eq!(busy, 300);
    }

    #[test]
    fn rejects_a_short_cpu_line() {
        let (busy, idle) = parse_cpu("cpu 1 2\n".as_bytes());
        assert_eq!((busy, idle), (0, 0));
    }

    #[test]
    fn parses_memory_with_available() {
        let mem = "MemTotal:        4000000 kB\nMemFree:         1000000 kB\nMemAvailable:    2000000 kB\nBuffers:          200000 kB\n";
        let (used, total) = parse_mem(mem.as_bytes());
        assert_eq!(total, 4_000_000 / 1024);
        assert_eq!(used, 2_000_000 / 1024);
    }

    #[test]
    fn parses_memory_without_available() {
        let mem = "MemTotal:        4000000 kB\nMemFree:         1000000 kB\n";
        let (used, total) = parse_mem(mem.as_bytes());
        assert_eq!(total, 4_000_000 / 1024);
        assert_eq!(used, 3_000_000 / 1024);
    }

    #[test]
    fn collector_records_history() {
        let collector = Collector::new(Duration::from_secs(1), 2, "/");
        collector.sample_once();
        let snapshot = collector.snapshot();
        assert_eq!(snapshot.history.len(), 1);
        assert!(snapshot.current.captured_at.ends_with('Z'));
    }
}
