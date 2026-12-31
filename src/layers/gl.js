/** 编译程序，并按 uniform 的真实类型提供统一的赋值接口：program.set({ uName: value }) */
export function createProgram(gl, vertexSource, fragmentSource) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader');
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'link');

  const setters = {
    [gl.FLOAT]: (at, v) => gl.uniform1f(at, v),
    [gl.FLOAT_VEC2]: (at, v) => gl.uniform2fv(at, v),
    [gl.FLOAT_VEC3]: (at, v) => gl.uniform3fv(at, v),
    [gl.FLOAT_VEC4]: (at, v) => gl.uniform4fv(at, v),
    [gl.BOOL]: (at, v) => gl.uniform1i(at, v ? 1 : 0),
    [gl.SAMPLER_2D]: (at, v) => gl.uniform1i(at, v),
  };
  const uniforms = new Map();
  for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
    const { name, type } = gl.getActiveUniform(program, i);
    uniforms.set(name.replace('[0]', ''), { at: gl.getUniformLocation(program, name), write: setters[type] });
  }
  return {
    use: () => gl.useProgram(program),
    /** 未被该程序使用的名字会被忽略，因此两个 pass 可以共享同一份参数 */
    set(values) {
      for (const name in values) {
        const uniform = uniforms.get(name);
        if (uniform) uniform.write(uniform.at, values[name]);
      }
    },
  };
}

export const releaseContext = (gl) => gl?.getExtension('WEBGL_lose_context')?.loseContext();
