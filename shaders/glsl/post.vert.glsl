out vec2 v_ndc;
void main() {
    vec2 p[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
    v_ndc = p[gl_VertexID];
    gl_Position = vec4(p[gl_VertexID], 0.0, 1.0);
}
