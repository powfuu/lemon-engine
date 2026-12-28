// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Agents run Godot through this same executable (`$GODOT`): queue, no focus stealing, no orphans.
    if lemon_motor_lib::godot_proxy::wanted() {
        std::process::exit(lemon_motor_lib::godot_proxy::run());
    }
    lemon_motor_lib::run()
}
