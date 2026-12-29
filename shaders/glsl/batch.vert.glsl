in vec3 a_position;
in vec3 a_normal;
in vec2 a_uv;
in vec4 a_tangent;
in vec4 a_color;
in vec4 a_model0;
in vec4 a_model1;
in vec4 a_model2;
in vec4 a_model3;
uniform mat4 u_view_proj;
uniform mat3 u_normal_matrix;
out vec3 v_world_pos;
out vec3 v_normal_world;
out vec2 v_uv;
out vec3 v_tangent_world;
out float v_tangent_sign;
out vec4 v_color;
void main() {
    mat4 model = mat4(a_model0, a_model1, a_model2, a_model3);
    vec4 world = model * vec4(a_position, 1.0);
    v_world_pos = world.xyz;
    v_normal_world = normalize(mat3(model) * a_normal);
    v_uv = a_uv;
    v_tangent_world = mat3(model) * a_tangent.xyz;
    v_tangent_sign = a_tangent.w;
    v_color = a_color;
    gl_Position = u_view_proj * world;
}
