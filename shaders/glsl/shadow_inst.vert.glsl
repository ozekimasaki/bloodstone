in vec3 a_position;
in vec2 a_uv;
in vec4 a_model0;
in vec4 a_model1;
in vec4 a_model2;
in vec4 a_model3;
uniform mat4 u_light_view_proj;
uniform vec4 u_uv_transform;
uniform vec4 u_uv_rotation;
uniform int u_face;
out vec2 v_uv;
void main() {
    mat4 model = mat4(a_model0, a_model1, a_model2, a_model3);
    vec2 uv_s = a_uv * u_uv_transform.zw;
    v_uv = vec2(u_uv_rotation.x * uv_s.x + u_uv_rotation.y * uv_s.y,
                u_uv_rotation.z * uv_s.x + u_uv_rotation.w * uv_s.y) + u_uv_transform.xy;
    gl_Position = u_light_view_proj * model * vec4(a_position, 1.0);
}
