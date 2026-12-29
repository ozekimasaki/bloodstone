precision highp float;
flat in uint v_color;
out vec4 frag_color;
void main() {
    frag_color = vec4(vec3(float(v_color & 255u), float((v_color >> 8u) & 255u), float((v_color >> 16u) & 255u)) / 255.0, 1.0);
}
