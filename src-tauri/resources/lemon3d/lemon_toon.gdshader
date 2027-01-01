shader_type spatial;
// Lemon Studio: cel shading de dos tonos, igual que la vista previa de la pestaña 3D.
render_mode specular_disabled;

uniform vec4 base : source_color = vec4(1.0);
uniform vec4 shade : source_color = vec4(0.5, 0.5, 0.5, 1.0);
/** Dónde corta la luz (-1..1). */
uniform float cut : hint_range(-1.0, 1.0) = 0.05;

void fragment() {
	ALBEDO = base.rgb;
	ROUGHNESS = 1.0;
}

void light() {
	float lit = smoothstep(cut - 0.02, cut + 0.02, dot(NORMAL, LIGHT)) * smoothstep(0.35, 0.45, LIGHT_IS_DIRECTIONAL ? ATTENUATION : 1.0);
	vec3 dark = shade.rgb / max(base.rgb, vec3(0.02));
	DIFFUSE_LIGHT += mix(dark, vec3(1.0), lit) * LIGHT_COLOR / PI * (LIGHT_IS_DIRECTIONAL ? 1.0 : ATTENUATION);
}
