in vec3 a_position;
in vec3 a_normal;
in vec2 a_uv;
in vec4 a_tangent;
in vec4 a_color;
in uvec4 a_joints;
in vec4 a_weights;
uniform int u_skin;
uniform int u_morph_count;
uniform float u_morph_weights[8];
uniform highp sampler2D u_palette;
uniform highp sampler2D u_morph_tex;

vec3 bs_morph_pos(vec3 p) {
    for (int t = 0; t < 8; t++) {
        if (t >= u_morph_count) break;
        float w = u_morph_weights[t];
        if (w == 0.0) continue;
        p += w * texelFetch(u_morph_tex, ivec2(gl_VertexID, t * 2), 0).xyz;
    }
    return p;
}
vec3 bs_morph_nrm(vec3 n) {
    for (int t = 0; t < 8; t++) {
        if (t >= u_morph_count) break;
        float w = u_morph_weights[t];
        if (w == 0.0) continue;
        n += w * texelFetch(u_morph_tex, ivec2(gl_VertexID, t * 2 + 1), 0).xyz;
    }
    return n;
}
vec4 bs_skin_pos(vec4 p) {
    vec4 sp = vec4(0.0);
    for (int j = 0; j < 4; j++) {
        float w = a_weights[j];
        if (w == 0.0) continue;
        int joint = int(a_joints[j]);
        mat4 pal = mat4(
            texelFetch(u_palette, ivec2(joint * 4 + 0, 0), 0),
            texelFetch(u_palette, ivec2(joint * 4 + 1, 0), 0),
            texelFetch(u_palette, ivec2(joint * 4 + 2, 0), 0),
            texelFetch(u_palette, ivec2(joint * 4 + 3, 0), 0));
        sp += w * (pal * p);
    }
    return sp;
}
vec3 bs_skin_nrm(vec3 n) {
    vec3 sn = vec3(0.0);
    for (int j = 0; j < 4; j++) {
        float w = a_weights[j];
        if (w == 0.0) continue;
        int joint = int(a_joints[j]);
        mat4 pal = mat4(
            texelFetch(u_palette, ivec2(joint * 4 + 0, 0), 0),
            texelFetch(u_palette, ivec2(joint * 4 + 1, 0), 0),
            texelFetch(u_palette, ivec2(joint * 4 + 2, 0), 0),
            texelFetch(u_palette, ivec2(joint * 4 + 3, 0), 0));
        sn += w * (mat3(pal) * n);
    }
    return sn;
}

uniform mat4 u_model;
uniform mat3 u_normal_matrix;
uniform mat4 u_view_proj;

out vec3 v_world_pos;
out vec3 v_normal_world;
out vec2 v_uv;
out vec3 v_tangent_world;
out float v_tangent_sign;
out vec4 v_color;

void main() {
    vec3 pos = a_position;
    vec3 nrm = a_normal;
    if (u_morph_count > 0) {
        pos = bs_morph_pos(pos);
        nrm = bs_morph_nrm(nrm);
    }
    if (u_skin > 0) {
        pos = bs_skin_pos(vec4(pos, 1.0)).xyz;
        nrm = bs_skin_nrm(nrm);
    }
    vec4 world = u_model * vec4(pos, 1.0);
    v_world_pos = world.xyz;
    v_normal_world = normalize(u_normal_matrix * nrm);
    v_uv = a_uv;
    v_tangent_world = u_normal_matrix * a_tangent.xyz;
    v_tangent_sign = a_tangent.w;
    v_color = a_color;
    gl_Position = u_view_proj * world;
}
