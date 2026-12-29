in vec3 a_position;
in uint a_color;
uniform mat4 u_view_proj;
flat out uint v_color;
void main() {
    v_color = a_color;
    gl_Position = u_view_proj * vec4(a_position, 1.0);
}
