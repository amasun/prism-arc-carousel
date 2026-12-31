export const RAD = Math.PI / 180;

export const clamp = (x, min = 0, max = 1) => Math.min(max, Math.max(min, x));

/** 0..1 上的 smoothstep，输入自动截断 */
export const smooth = (x) => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};

/** 结果恒为非负的取模 */
export const wrap = (x, n) => ((x % n) + n) % n;

/** 与帧率无关的指数趋近：每帧向目标靠近的比例 */
export const approach = (dt, rate) => -Math.expm1(-dt * rate);

export const px = (x) => `${x.toFixed(2)}px`;
