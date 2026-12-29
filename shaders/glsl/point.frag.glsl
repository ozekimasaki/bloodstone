precision highp float;
flat in uint v_color;
out vec4 frag_color;
void main() {
    vec4 c = vec4(float(v_color & 255u), float((v_color >> 8u) & 255u), float((v_color >> 16u) & 255u), float((v_color >> 24u) & 255u)) / 255.0;
    vec2 d = gl_PointCoord - vec2(0.5);
    float r = length(d);
    if (r > 0.5) discard;
    float a = c.a * smoothstep(0.5, 0.35, r);
    if (a <= 0.0) discard;
    frag_color = vec4(c.rgb, a);
}
