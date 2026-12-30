in vec3 a_position;
in vec2 a_uv;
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
vec3 bs_unused_nrm(vec3 n) {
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
vec3 bs_unused_skin_nrm(vec3 n) {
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
uniform mat4 u_light_view_proj;
uniform vec4 u_uv_transform;
uniform vec4 u_uv_rotation;
uniform int u_face;

out vec2 v_uv;

void main() {
    vec3 pos = a_position;
    if (u_morph_count > 0) pos = bs_morph_pos(pos);
    if (u_skin > 0) pos = bs_skin_pos(vec4(pos, 1.0)).xyz;
    vec2 uv_s = a_uv * u_uv_transform.zw;
    v_uv = vec2(u_uv_rotation.x * uv_s.x + u_uv_rotation.y * uv_s.y,
                u_uv_rotation.z * uv_s.x + u_uv_rotation.w * uv_s.y) + u_uv_transform.xy;
    gl_Position = u_light_view_proj * u_model * vec4(pos, 1.0);
}
