in vec3 a_position;
in float a_size;
in uint a_color;
uniform mat4 u_view_proj;
uniform vec3 u_camera_pos;
uniform float u_point_scale;
flat out uint v_color;
void main() {
    v_color = a_color;
    vec4 clip = u_view_proj * vec4(a_position, 1.0);
    float dist = max(length(a_position - u_camera_pos), 0.001);
    gl_PointSize = clamp(a_size * u_point_scale / dist, 1.0, 64.0);
    gl_Position = clip;
}
