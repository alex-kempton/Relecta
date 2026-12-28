// Don't open a console window behind the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::process::ExitCode;

fn main() -> ExitCode {
    // An AI assistant's program started this to speak with the app that is running.
    #[cfg(desktop)]
    if std::env::args_os().nth(1).is_some_and(|a| a == "--mcp") {
        return relecta_app::relay();
    }
    relecta_app::run();
    ExitCode::SUCCESS
}
