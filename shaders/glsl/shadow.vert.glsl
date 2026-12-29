in vec3 a_position;
in vec2 a_uv;

uniform mat4 u_model;
uniform mat4 u_light_view_proj;
uniform vec4 u_uv_transform;

out vec2 v_uv;

void main() {
    v_uv = a_uv * u_uv_transform.zw + u_uv_transform.xy;
    gl_Position = u_light_view_proj * u_model * vec4(a_position, 1.0);
}
