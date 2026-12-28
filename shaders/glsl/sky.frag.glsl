precision highp float;

in vec2 v_ndc;
out vec4 frag_color;

const float GAMMA = 2.2;
const float ACES_A = 2.51;
const float ACES_B = 0.03;
const float ACES_C = 2.43;
const float ACES_D = 0.59;
const float ACES_E = 0.14;
const float DITHER_SCALE = 52.9829189;
const float DITHER_DOT_X = 0.06711056;
const float DITHER_DOT_Y = 0.00583715;

float dither_noise(vec2 pixel_coord) {
    return fract(DITHER_SCALE * fract(dot(pixel_coord, vec2(DITHER_DOT_X, DITHER_DOT_Y))));
}

vec3 aces_tonemap(vec3 x) {
    return clamp((x * (ACES_A * x + ACES_B)) / (x * (ACES_C * x + ACES_D) + ACES_E), 0.0, 1.0);
}

vec3 finalize_lit(vec3 linear_color, vec2 pixel_coord) {
    vec3 color = pow(aces_tonemap(linear_color), vec3(1.0 / GAMMA));
    color += vec3((dither_noise(pixel_coord) - 0.5) / 255.0);
    return color;
}

vec3 sky_linear(vec2 ndc) {
    vec2 uv = vec2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    float t = clamp(uv.y, 0.0, 1.0);
    vec3 grad = mix(vec3(0.020, 0.028, 0.055), vec3(0.004, 0.006, 0.012), t);
    vec2 d = (uv - vec2(0.5, 0.38)) * vec2(1.6, 1.0);
    float glow_t = clamp(1.0 - length(d) / 0.7, 0.0, 1.0);
    vec3 glow = vec3(0.025, 0.055, 0.075) * pow(glow_t, 2.0);
    return grad + glow;
}

void main() {
    vec3 linear_color = sky_linear(v_ndc);
    frag_color = vec4(finalize_lit(linear_color, gl_FragCoord.xy), 1.0);
}
