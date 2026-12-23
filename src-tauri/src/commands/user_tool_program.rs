// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

//! Form-made agent tools that run a program.

use crate::commands::user_tools::{ProgramAction, ResolvedProgram, RunResult};
use tauri::async_runtime::Receiver;

const NOT_YET: &str = "Not available yet.";

/// Blocking: call from `spawn_blocking`.
pub(crate) fn run_program(_action: &ProgramAction, _input: &str, _stop: Receiver<()>) -> Result<RunResult, String> {
    Err(NOT_YET.into())
}

pub(crate) fn preview_program(_action: &ProgramAction, _input: &str) -> String {
    NOT_YET.into()
}

pub(crate) fn resolve(_path: &str) -> Result<ResolvedProgram, String> {
    Err(NOT_YET.into())
}
