//! Keeping one person's two devices the same while they are near each other.
//!
//! - `apple` and `others` find the other device and connect to it. A computer waits to be
//!   found, and an iPad looks for it.
//! - `secure` makes sure that it is the other device, and that nobody can read along.
//! - `talk` is what they say then. What goes across is decided in `relecta-core`.

#[cfg(target_vendor = "apple")]
mod apple;
#[cfg(target_vendor = "apple")]
use apple as system;
#[cfg(not(target_vendor = "apple"))]
mod others;
#[cfg(not(target_vendor = "apple"))]
use others as system;
mod secure;
mod talk;

use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

pub use secure::{new_code, Key, Secure};
pub use talk::{answer, drive, pair_as_first, pair_as_second, Host};

/// What the other device is looked for under. Also in `Info.plist` and `Info.ios.plist`.
const SERVICE: &str = "_relecta._tcp";
/// For a lost connection.
const PATIENCE: Duration = Duration::from_secs(30);
/// More at once can only be someone else.
const MOST_AT_ONCE: usize = 8;

/// A connection that isn't secure by itself.
pub trait Stream: Read + Write + Send {}
impl<T: Read + Write + Send> Stream for T {}

/// Wait to be found under this name, until `stop` is set. Each connection is handled on a
/// thread of its own: an old one may not have noticed yet that the other device is gone.
pub fn listen(name: &str, stop: &AtomicBool, with: &(dyn Fn(Box<dyn Stream + '_>) + Sync)) -> Result<(), String> {
    system::listen(name, stop, with)
}

/// Look for the other device, and return what `with` made of the connection. `None` if it was
/// stopped, or if it is better to start looking afresh.
pub fn find<T>(
    name: &str,
    stop: &AtomicBool,
    with: &mut dyn FnMut(Box<dyn Stream + '_>) -> T,
) -> Result<Option<T>, String> {
    system::find(name, stop, with)
}

/// Wait, but notice when it has to stop. Returns whether it may go on.
pub fn pause(time: Duration, stop: &AtomicBool) -> bool {
    let until = Instant::now() + time;
    while !stop.load(Ordering::Relaxed) {
        let Some(left) = until.checked_duration_since(Instant::now()) else { return true };
        std::thread::sleep(left.min(Duration::from_millis(100)));
    }
    false
}
