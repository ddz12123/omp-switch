"use client";
// TactilePushButton — LeiBox tactile-push-button（社区投稿 少荃，引擎 CSS 内含原始署名注释，保持一并复制）。
// 本仓适配（相对上游原版）：引擎标记改为箭头图标的 36px 圆形按钮并支持 ariaLabel 选项（见
// TactilePushButtonEngine.js 中 "omp-switch adaptation" 注释与 motion-runtime 的 MotionOptions），
// 包装层补 onClick/title 透传；点击经 Shadow DOM 组合事件冒泡到宿主 div，键盘回车/空格同样触发。
import { useEffect, useRef } from "react";
import { mountTactilePushButton, type TactilePushButtonOptions } from "./TactilePushButtonEngine.js";
import type { MotionController } from "./motion-runtime";

export function TactilePushButton({
  options,
  className,
  onClick,
  title,
  ariaLabel,
}: {
  options?: TactilePushButtonOptions;
  className?: string;
  onClick?: () => void;
  title?: string;
  ariaLabel?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<MotionController | null>(null);
  useEffect(() => {
    const instance = mountTactilePushButton(host.current!, { ...options, ariaLabel });
    controller.current = instance;
    return () => {
      instance.destroy();
      controller.current = null;
    };
    // Options are updated below without remounting the state machine.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    controller.current?.update({ ...options, ariaLabel });
  }, [options, ariaLabel]);
  return (
    <div
      ref={host}
      className={className}
      data-motion-component="tactile-push-button"
      onClick={onClick}
      title={title}
    />
  );
}

export default TactilePushButton;