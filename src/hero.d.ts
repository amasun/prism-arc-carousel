import type { HeroConfig } from './config.js';
export type { HeroConfig };

export type ImageSource = string | HTMLImageElement | HTMLCanvasElement | ImageBitmap;

export interface Photo {
  /** 图片地址或已加载的图像。跨域图片需要允许 CORS */
  src: ImageSource;
  /** 卡片宽高比，缺省取图片自身比例（限制在 0.6..1.8），图片居中裁切 */
  aspect?: number;
  /** 背景字符画是否反相，使主体由密集字符构成；缺省粗略猜测，不理想时手动指定 */
  invert?: boolean;
  /** 只取图片的一部分 [x, y, 宽, 高]，用于雪碧图 */
  region?: [number, number, number, number];
  /** 图片已是正方形，且主体按 aspect 居中、四周已补边 */
  padded?: boolean;
  /** 构图较满时少裁一些 */
  tight?: boolean;
}

export type Theme = 'dark' | 'light' | 'auto';

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export interface HeroOptions {
  photos: (ImageSource | Photo)[];
  /** 出场顺序，photos 的下标；缺省按原顺序 */
  order?: number[];
  title?: string;
  description?: string;
  /** 按钮文字；留空则不显示按钮 */
  action?: string;
  /** 'auto' 跟随系统。默认 'dark' */
  theme?: Theme;
  config?: DeepPartial<HeroConfig>;
  /** 其高度决定 hero 的缩放。默认是整个页面 */
  viewport?: Element;
  /** 点击按钮、散场动画结束后调用。此后画面为空，用 destroy() 清理 */
  onLeave?: () => void;
  onError?: (error: Error) => void;
}

export interface Hero {
  readonly root: HTMLElement;
  /** 当前生效的完整参数；请用 setConfig 修改 */
  readonly config: HeroConfig;
  setConfig(overrides: DeepPartial<HeroConfig>): void;
  setTheme(theme: Theme): void;
  /** 播放散场动画，等同于点击按钮 */
  leave(): void;
  destroy(): void;
}

export function createHero(mount: Element, options: HeroOptions): Hero;
