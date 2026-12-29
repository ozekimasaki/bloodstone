precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 v_uv;
out vec4 frag_color;
uniform sampler2D u_map;
uniform vec4 u_color;
uniform int u_has_map;
void main() {
    vec4 c = u_color;
    if (u_has_map != 0) {
        c *= texture(u_map, v_uv);
    }
    if (c.a <= 0.0) discard;
    frag_color = vec4(c.rgb, c.a);
}
