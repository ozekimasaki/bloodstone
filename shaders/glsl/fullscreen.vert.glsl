out vec2 v_ndc;

const vec2 FULLSCREEN_TRI[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));

void main() {
    vec2 p = FULLSCREEN_TRI[gl_VertexID];
    v_ndc = p;
    gl_Position = vec4(p, 1.0, 1.0);
}
