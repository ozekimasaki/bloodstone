precision highp float;
precision highp int;
precision highp sampler2D;

in vec2 v_uv;
out vec4 frag_color;

uniform int u_mask_enabled;
uniform float u_base_alpha;
uniform float u_mat_cutoff;
uniform sampler2D u_albedo_map;

void main() {
    if (u_mask_enabled != 0) {
        float a = u_base_alpha * texture(u_albedo_map, v_uv).a;
        if (a < u_mat_cutoff) {
            discard;
        }
    }
    float z = gl_FragCoord.z;
    frag_color = vec4(z, z * z, 0.0, 1.0);
}