// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Agents run Godot through this same executable (`$GODOT`): queue, no focus stealing, no orphans.
    // Agent tools (`"$LEMON_TOOLS" lemon-image …`) come first: their environment also has the Godot proxy set.
    if let Some(code) = lemon_motor_lib::agent_tools::dispatch() {
        std::process::exit(code);
    }
    if lemon_motor_lib::godot_proxy::wanted() {
        std::process::exit(lemon_motor_lib::godot_proxy::run());
    }
    lemon_motor_lib::run()
}
