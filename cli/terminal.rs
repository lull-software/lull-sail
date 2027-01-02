//! What a command needs of the terminal and Fret does not have: a program that uses the same one, and Ctrl+C.
use std::io::{Read, Result};
use std::os::fd::IntoRawFd;
use std::os::unix::net::UnixStream;
use std::process::Command;
use std::sync::atomic::{AtomicI32, Ordering};

extern "C" {
    fn signal(signal: i32, does: extern "C" fn(i32)) -> usize;
    fn write(file: i32, what: *const u8, size: usize) -> isize;
}

pub fn run_here(words: &[String]) -> bool {
    Command::new(&words[0]).args(&words[1..]).status().is_ok_and(|how| how.success())
}

static TOLD: AtomicI32 = AtomicI32::new(-1);
extern "C" fn tell(_: i32) {
    unsafe { write(TOLD.load(Ordering::Relaxed), b"!".as_ptr(), 1) };
}
pub fn on_interrupt(does: impl Fn() + Send + 'static) -> Result<()> {
    let (mut hears, tells) = UnixStream::pair()?;
    TOLD.store(tells.into_raw_fd(), Ordering::Relaxed);
    std::thread::spawn(move || {
        while hears.read_exact(&mut [0]).is_ok() {
            does()
        }
    });
    unsafe { signal(2, tell) };
    Ok(())
}
