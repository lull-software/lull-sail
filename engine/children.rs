//! Starts the other programs, with what Fret's own `system` does not do: a process group of their own, and an environment that loses names.
use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::io::Result;
use std::os::fd::{IntoRawFd, OwnedFd};
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicI32, Ordering};

pub struct Started {
    pub id: i64,
    pub typed: i64,
    pub out: i64,
    pub err: i64,
}
extern "C" {
    fn setsid() -> i32;
    fn kill(id: i32, signal: i32) -> i32;
    fn signal(signal: i32, does: extern "C" fn(i32)) -> usize;
}

/// What a Claude Code session or Electron around Sail sets would make the program join that session, or run as plain Node.
fn of_a_session(name: &OsStr) -> bool {
    let name = name.to_string_lossy();
    name.starts_with("CLAUDE_CODE_") || ["CLAUDECODE", "CLAUDE_PID", "ELECTRON_RUN_AS_NODE", "ELECTRON_NO_ATTACH_CONSOLE"].contains(&&*name)
}
/// A line to the program: our end, and its end.
fn line() -> Result<(i64, Stdio)> {
    let (ours, its) = UnixStream::pair()?;
    ours.set_nonblocking(true)?;
    Ok((ours.into_raw_fd() as i64, OwnedFd::from(its).into()))
}
fn run(program: &mut Command, ended: impl Fn(Option<i64>) + Send + 'static) -> Result<i64> {
    let mut child = program.spawn()?;
    let id = child.id();
    std::thread::spawn(move || ended(child.wait().ok().and_then(|how| how.code()).map(i64::from)));
    Ok(id.into())
}

pub fn launch(words: &[String], folder: &str, more: &BTreeMap<String, String>, typed: bool, ended: impl Fn(Option<i64>) + Send + 'static) -> Result<Started> {
    let mut program = Command::new(&words[0]);
    program.args(&words[1..]).current_dir(folder).envs(more);
    let names: Vec<_> = std::env::vars_os().map(|(name, _)| name).chain(more.keys().map(|k| k.into())).collect();
    for name in names.iter().filter(|name| of_a_session(name)) {
        program.env_remove(name);
    }
    let mut ours = [-1; 3];
    let mut its = [Stdio::null(), Stdio::null(), Stdio::null()];
    for i in if typed { 0 } else { 1 }..3 {
        (ours[i], its[i]) = line()?
    }
    let [stdin, stdout, stderr] = its;
    program.stdin(stdin).stdout(stdout).stderr(stderr);
    unsafe {
        program.pre_exec(|| {
            setsid();
            Ok(())
        })
    };
    Ok(Started { id: run(&mut program, ended)?, typed: ours[0], out: ours[1], err: ours[2] })
}

static INSIDE: AtomicI32 = AtomicI32::new(0);
extern "C" fn pass_on(signal: i32) {
    unsafe { kill(INSIDE.load(Ordering::Relaxed), signal) };
}
pub fn launch_inside(words: &[String], ended: impl Fn(Option<i64>) + Send + 'static) -> Result<i64> {
    let (ours, its) = line()?;
    let mut program = Command::new(words.first().map_or("", |w| w));
    let id = run(program.args(words.iter().skip(1)).stdin(its), ended).unwrap_or_else(|why| {
        eprintln!("{why}");
        std::process::exit(1)
    });
    INSIDE.store(id as i32, Ordering::Relaxed);
    for one in [1, 2, 15] {
        unsafe { signal(one, pass_on) };
    }
    Ok(ours)
}
