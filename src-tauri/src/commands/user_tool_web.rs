// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

//! Form-made agent tools that call a web service.

use crate::commands::user_tools::{Key, RunResult, ToolField, Values, WebAction};
use tauri::async_runtime::Receiver;

const NOT_YET: &str = "Not available yet.";

pub(crate) async fn run_web(
    _action: &WebAction,
    _fields: &[ToolField],
    _values: &Values,
    _key: Option<&Key>,
    _stop: Receiver<()>,
) -> Result<RunResult, String> {
    Err(NOT_YET.into())
}

pub(crate) fn preview_web(_action: &WebAction, _fields: &[ToolField], _values: &Values) -> Result<String, String> {
    Err(NOT_YET.into())
}
