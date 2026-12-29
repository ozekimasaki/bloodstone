uniform mat4 u_view_proj;
uniform vec3 u_cam_right;
uniform vec3 u_cam_up;
uniform vec3 u_pos;
uniform float u_size;
uniform float u_rot;
out vec2 v_uv;
void main() {
    vec2 corner[6] = vec2[6](
        vec2(-0.5, -0.5), vec2(0.5, -0.5), vec2(0.5, 0.5),
        vec2(-0.5, -0.5), vec2(0.5, 0.5), vec2(-0.5, 0.5)
    );
    vec2 c = corner[gl_VertexID];
    float cs = cos(u_rot);
    float sn = sin(u_rot);
    vec2 r = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
    vec3 world = u_pos + (u_cam_right * r.x + u_cam_up * r.y) * u_size;
    v_uv = c + vec2(0.5);
    gl_Position = u_view_proj * vec4(world, 1.0);
}
