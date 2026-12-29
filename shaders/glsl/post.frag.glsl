precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 v_ndc;
out vec4 frag_color;
uniform sampler2D u_src;
uniform int u_op;
uniform int u_mode;
uniform vec4 u_p0;
uniform vec4 u_p1;
uniform vec2 u_texel;
vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 tonemap(vec3 c) {
    if (u_mode == 1) return c / (c + vec3(1.0));
    if (u_mode == 2) return clamp(c, 0.0, 1.0);
    if (u_mode == 3) return c;
    return aces(c);
}
void main() {
    vec2 uv = v_ndc * 0.5 + 0.5;
    vec3 c = texture(u_src, uv).rgb;
    if (u_op == 0) {
        c = tonemap(c * u_p0.x);
        c = pow(c, vec3(1.0 / max(u_p0.y, 0.01)));
        if (u_p0.z > 0.5) {
            float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
            c += vec3((n - 0.5) / 255.0);
        }
    } else if (u_op == 1) {
        vec3 sum = vec3(0.0);
        for (int i = -2; i <= 2; i++) {
            for (int j = -2; j <= 2; j++) {
                vec3 s = texture(u_src, uv + vec2(float(i), float(j)) * u_texel * u_p0.z).rgb;
                float l = dot(s, vec3(0.2126, 0.7152, 0.0722));
                sum += s * max(l - u_p0.x, 0.0);
            }
        }
        c += sum * (u_p0.y / 25.0);
    } else if (u_op == 2) {
        vec3 nw = texture(u_src, uv + vec2(-1.0, -1.0) * u_texel).rgb;
        vec3 ne = texture(u_src, uv + vec2(1.0, -1.0) * u_texel).rgb;
        vec3 sw = texture(u_src, uv + vec2(-1.0, 1.0) * u_texel).rgb;
        vec3 se = texture(u_src, uv + vec2(1.0, 1.0) * u_texel).rgb;
        vec3 m = texture(u_src, uv).rgb;
        vec3 luma = vec3(0.299, 0.587, 0.114);
        float lnw = dot(nw, luma), lne = dot(ne, luma), lsw = dot(sw, luma), lse = dot(se, luma), lm = dot(m, luma);
        float lmin = min(lm, min(min(lnw, lne), min(lsw, lse)));
        float lmax = max(lm, max(max(lnw, lne), max(lsw, lse)));
        vec2 dir = vec2(-((lnw + lne) - (lsw + lse)), ((lnw + lsw) - (lne + lse)));
        float reduce = max((lnw + lne + lsw + lse) * 0.03125, 0.0078125);
        float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
        dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * u_texel;
        vec3 a = 0.5 * (texture(u_src, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture(u_src, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
        vec3 b = a * 0.5 + 0.25 * (texture(u_src, uv + dir * -0.5).rgb + texture(u_src, uv + dir * 0.5).rgb);
        float lb = dot(b, luma);
        c = (lb < lmin || lb > lmax) ? a : b;
    } else if (u_op == 3) {
        vec2 d = uv - vec2(0.5);
        float v = smoothstep(u_p0.y, u_p0.y - max(u_p0.z, 0.001), length(d));
        c *= mix(1.0 - u_p0.x, 1.0, v);
    }
    frag_color = vec4(c, 1.0);
}
