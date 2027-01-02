//! Hears that the program is asked to stop, which Fret has nothing for.
use std::io::{Read, Result};
use std::os::fd::IntoRawFd;
use std::os::unix::net::UnixStream;
use std::sync::atomic::{AtomicI32, Ordering};

extern "C" {
    fn signal(signal: i32, does: extern "C" fn(i32)) -> usize;
    fn write(file: i32, what: *const u8, size: usize) -> isize;
}

static TOLD: AtomicI32 = AtomicI32::new(-1);
/// Little may be done while a signal is handled, so a thread does the rest.
extern "C" fn tell(_: i32) {
    unsafe { write(TOLD.load(Ordering::Relaxed), b"!".as_ptr(), 1) };
}

/// Does this on SIGINT and SIGTERM, instead of stopping at once.
pub fn on_stop(does: impl Fn() + Send + 'static) -> Result<()> {
    let (mut hears, tells) = UnixStream::pair()?;
    TOLD.store(tells.into_raw_fd(), Ordering::Relaxed);
    std::thread::spawn(move || {
        while hears.read_exact(&mut [0]).is_ok() {
            does()
        }
    });
    for one in [2, 15] {
        unsafe { signal(one, tell) };
    }
    Ok(())
}
