import React, { useState, useEffect, useRef } from 'react';

function LeftSlide({ onToolChange, onColorChange, brushWidth, onBrushWidthChange, zoom }) {
  const [activeTool, setActiveTool] = useState(null);
  const [openMenu, setOpenMenu] = useState(null);
  const [selectedInline, setSelectedInline] = useState({});
  const [activeColor, setActiveColor] = useState(
    () => getComputedStyle(document.documentElement).getPropertyValue("--BackgroundColor").trim() || "#14213d"
  );
  const [colors, setColors] = useState([
    "#000000", "#434343", "#666666", "#cdcdcd", "#ececec", "#ffffff",
    "#ff0000", "#ff4500", "#ff8c00", "#ffa500", "#ffd700", "#ffff00",
    "#9acd32", "#00ff00", "#32cd32", "#008000", "#00fa9a", "#00ced1",
    "#00ffff", "#1e90ff", "#0000ff", "#000080", "#4b0082", "#8a2be2",
    "#9400d3", "#ff00ff", "#ff1493", "#ff69b4", "#8b4513", "#d2691e"
  ]);
  const colorInputRef = useRef(null);
  const cursorRef = useRef(null);
  const pointerPositionRef = useRef({ x: 0, y: 0 });
  const cursorAnchorRef = useRef({ x: 0, y: 0 });
  const splashTimeoutRef = useRef(null);

  useEffect(() => {
    onToolChange?.(activeTool);
  }, [activeTool, onToolChange]);

  useEffect(() => {
    onColorChange?.(activeColor);
  }, [activeColor, onColorChange]);

  const Icons = [
    { id: "pen-fancy", cursorShape: "cursor-pen-nib" },
    { id: "marker" },
    { id: "pencil" },
    { id: "eraser", cursorShape: "eraser-patch" },
    { id: "broom", cursorShape: "eraser-object" },
    {
      id: "shapes",
      cursorIcon: { id: "plus" },
      inline: [
        { id: "circle" },
        { id: "square", type: "regular" },
        { id: "play" }
      ],
    },
    {
      id: "heading",
      cursorIcon: { id: "i-cursor" },
    },
    { id: "palette", inline: colors },
  ];

  useEffect(() => {
    const shouldHideSystemCursor = Boolean(
      activeTool && window.matchMedia('(pointer: fine)').matches
    );
    document.documentElement.classList.toggle('whiteboard-tool-active', shouldHideSystemCursor);

    return () => {
      document.documentElement.classList.remove('whiteboard-tool-active');
    };
  }, [activeTool]);

  useEffect(() => {
    let frameId = 0;

    const positionCursor = (x, y) => {
      pointerPositionRef.current = { x, y };
      if (frameId) return;
      frameId = window.requestAnimationFrame(() => {
        const cursor = cursorRef.current;
        if (cursor) {
          const { x: offsetX, y: offsetY } = cursorAnchorRef.current;
          const { x: pointerX, y: pointerY } = pointerPositionRef.current;
          cursor.style.transform = `translate3d(${pointerX + offsetX}px, ${pointerY + offsetY}px, 0) translate(-50%, -50%)`;
        }
        frameId = 0;
      });
    };

    const moveCursor = (x, y) => {
      positionCursor(x, y);
    };

    const handlePointerMove = (event) => moveCursor(event.clientX, event.clientY);
    const handleMouseMove = (event) => moveCursor(event.clientX, event.clientY);
    const handleTouchMove = (event) => {
      const touch = event.touches[0];
      if (touch) moveCursor(touch.clientX, touch.clientY);
    };

    const handlePointerDown = (event) => {
      moveCursor(event.clientX, event.clientY);
      const cursor = cursorRef.current;
      if (!cursor || !activeTool) return;
      window.clearTimeout(splashTimeoutRef.current);
      cursor.querySelector('.cursor-splash')?.remove();
      const splash = document.createElement('span');
      splash.className = 'cursor-splash';
      cursor.append(splash);
    };

    const handleTouchStart = (event) => {
      const touch = event.touches[0];
      if (touch) moveCursor(touch.clientX, touch.clientY);
    };

    const handlePointerUp = () => {
      const cursor = cursorRef.current;
      if (!cursor || !activeTool) return;
      window.clearTimeout(splashTimeoutRef.current);
      splashTimeoutRef.current = window.setTimeout(() => {
        cursor.querySelector('.cursor-splash')?.remove();
      }, 240);
    };

    const handlePointerCancel = () => {
      const cursor = cursorRef.current;
      if (!cursor) return;
      window.clearTimeout(splashTimeoutRef.current);
      cursor.querySelector('.cursor-splash')?.remove();
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    window.addEventListener('pointerup', handlePointerUp, { passive: true });
    window.addEventListener('pointercancel', handlePointerCancel, { passive: true });
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      if (frameId) window.cancelAnimationFrame(frameId);
      window.clearTimeout(splashTimeoutRef.current);
    };
  }, [activeTool]);

  useEffect(() => {
    const cursor = cursorRef.current;
    if (!activeTool || !cursor) return;
    const { x, y } = pointerPositionRef.current;
    const { x: offsetX, y: offsetY } = cursorAnchorRef.current;
    cursor.style.transform = `translate3d(${x + offsetX}px, ${y + offsetY}px, 0) translate(-50%, -50%)`;
  }, [activeTool, brushWidth, zoom]);

  useEffect(() => {
    if (!activeTool) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        setActiveTool(null);
        setOpenMenu(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeTool]);

  useEffect(() => {
    const inputEl = colorInputRef.current;
    if (!inputEl) return;

    const handleFinalColor = (e) => {
      const pickedColor = e.target.value;
      setColors((prev) => (prev.includes(pickedColor) ? prev : [...prev, pickedColor]));
      setActiveColor(pickedColor);
      setSelectedInline((prev) => ({ ...prev, palette: pickedColor }));
      setOpenMenu(null);
    };

    inputEl.addEventListener("change", handleFinalColor);
    return () => {
      inputEl.removeEventListener("change", handleFinalColor);
    };
  }, [openMenu]);

  const handleSelectTool = (tool) => {
    if (tool.id === "palette") {
      if (!activeTool) return;
      setOpenMenu((prev) => (prev === tool.id ? null : tool.id));
      return;
    }

    // فصلنا shapes لوحدها لأن ليها قائمة inline
    if (tool.id === "shapes") {
      setOpenMenu((prev) => (prev === tool.id ? null : tool.id));
      const currentShape = selectedInline["shapes"] || tool.inline[0];
      setActiveTool({
        ...tool.cursorIcon,
        parentId: tool.id,
        selectedShape: currentShape,
      });
      return;
    }

    // فصلنا heading لوحدها عشان ملهاش inline
    if (tool.id === "heading") {
      setOpenMenu(null);
      setActiveTool({
        ...tool.cursorIcon,
        parentId: tool.id,
      });
      return;
    }

    setOpenMenu(null);
    setActiveTool((prev) => (prev?.id === tool.id && !prev?.parentId ? null : tool));
  };

  const handleSelectSubItem = (parentTool, subItem) => {
    setSelectedInline((prev) => ({ ...prev, [parentTool.id]: subItem }));
    setOpenMenu(null);

    if (parentTool.id === "palette") {
      setActiveColor(subItem);
    } else if (parentTool.id === "shapes") {
      setActiveTool({
        ...parentTool.cursorIcon,
        parentId: parentTool.id,
        selectedShape: subItem,
      });
    }
  };

  const selectedToolId = activeTool?.parentId || activeTool?.id;
  const previewWidth = selectedToolId === 'pen-fancy' ? 1 : brushWidth;
  const previewHeight = Math.max(1, previewWidth * zoom);
  const isPenTool = ['pen-fancy', 'marker', 'pencil'].includes(selectedToolId);
  const penIconSize = Math.max(20, (brushWidth * zoom) / 2);
  const cursorIconSize = isPenTool
    ? penIconSize
    : selectedToolId === 'eraser'
      ? Math.max(18, previewWidth * zoom)
      : 20;
  const cursorWidth = selectedToolId === 'eraser' ? previewWidth * zoom : cursorIconSize;
  const cursorHeight = selectedToolId === 'eraser' ? previewHeight : cursorIconSize;
  const isShapeTool = selectedToolId === 'shapes';
  const previewShape = isShapeTool ? activeTool.selectedShape?.id : null;
  const cursorIcon = isShapeTool ? activeTool.selectedShape : activeTool;
  const cursorType = cursorIcon?.type || 'solid';
  const cursorAnchor = isPenTool
    ? {
        x: selectedToolId === 'pen-fancy'
          ? penIconSize / 2
          : selectedToolId === 'marker'
            ? penIconSize * 0.825
            : penIconSize / 2,
        y: selectedToolId === 'pen-fancy' ? 0 : -penIconSize / 2,
      }
    : { x: 0, y: 0 };
  cursorAnchorRef.current = cursorAnchor;

  return (
    <>
      <div className="LeftSlide">
        {Icons.map((N) => {
          const isPaletteDisabled = N.id === "palette" && !activeTool;
          const currentSub = selectedInline[N.id];
          const isIconSub = currentSub && typeof currentSub === "object";
          const displayId = isIconSub ? currentSub.id : N.id;
          const displayType = isIconSub ? (currentSub.type || "solid") : (N.type || "solid");
          const isActive = activeTool?.id === N.id || activeTool?.parentId === N.id;

          return (
            <div key={N.id} style={{ position: "relative", display: "inline-block" }}>
              <button
                onClick={() => handleSelectTool(N)}
                disabled={isPaletteDisabled}
                className={`Circle ${isActive ? "active" : ""}`}
                style={{
                  opacity: isPaletteDisabled ? 0.4 : 1,
                  pointerEvents: isPaletteDisabled ? "none" : "auto",
                }}
              >
                <i
                  className={`fa-${displayType} fa-${displayId}`}
                  style={N.id === "palette" ? { color: activeColor } : {}}
                ></i>
              </button>

              {N.inline && openMenu === N.id && (
                <div
                  className="InlineMenu"
                  style={{
                    position: "absolute",
                    left: "140%",
                    top: "50%",
                    transform: "translateY(-50%)",
                    display: N.id === "palette" ? "grid" : "flex",
                    gridTemplateColumns: N.id === "palette" ? "repeat(6, 1fr)" : undefined,
                    gap: "8px",
                    background: "var(--Color)",
                    padding: "10px",
                    borderRadius: "10px",
                    boxShadow: "0 2px 10px rgba(0,0,0,0.15)",
                    zIndex: 1000,
                    width: N.id === "palette" ? "max-content" : undefined,
                  }}
                >
                  {N.inline.map((sub, idx) => {
                    const isColor = typeof sub === "string";
                    return (
                      <button
                        key={isColor ? sub + idx : sub.id + idx}
                        onClick={() => handleSelectSubItem(N, sub)}
                        className="Circle"
                        style={
                          isColor
                            ? {
                                backgroundColor: sub,
                                width: "24px",
                                height: "24px",
                                borderRadius: "50%",
                                border: activeColor === sub ? "2px solid #000" : "1px solid #ccc",
                                padding: 0,
                              }
                            : {}
                        }
                      >
                        {!isColor && (
                          <i className={`fa-${sub.type || "solid"} fa-${sub.id}`}></i>
                        )}
                      </button>
                    );
                  })}

                  {N.id === "palette" && (
                    <>
                      <button
                        onClick={() => colorInputRef.current.click()}
                        className="Circle NotActive"
                        style={{
                          width: "24px",
                          height: "24px",
                          borderRadius: "50%",
                          border: "1px dashed #666",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          background: "#f9f9f9",
                          padding: 0,
                        }}
                      >
                        <i className="fa-solid fa-plus" style={{ fontSize: "12px", color: "#333" }}></i>
                      </button>
                      <input
                        ref={colorInputRef}
                        type="color"
                        defaultValue="#000000"
                        style={{ display: "none" }}
                      />
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
        <div className="brush-size">
          <label htmlFor="brush-width">السمك</label>
          <input
            id="brush-width"
            type="range"
            min="1"
            max="100"
            value={brushWidth}
            onChange={(event) => onBrushWidthChange(Number(event.target.value))}
            aria-label="سمك القلم بالبكسل"
          />
          <output htmlFor="brush-width">{brushWidth}px</output>
        </div>
      </div>

      {activeTool && (
        <div
          ref={cursorRef}
          className={[
            'floatingicon',
            'cursor-tool-icon',
            `cursor-tool-${selectedToolId}`,
            isShapeTool ? `cursor-shape-${previewShape}` : '',
          ].filter(Boolean).join(' ')}
          style={{
            width: `${cursorWidth}px`,
            height: `${cursorHeight}px`,
            '--tool-icon-size': `${cursorIconSize}px`,
            '--cursor-anchor-x': `${cursorAnchor.x}px`,
            '--cursor-anchor-y': `${cursorAnchor.y}px`,
            color: activeColor,
          }}
          aria-hidden="true"
        >
          <i className={`fa-${cursorType} fa-${cursorIcon?.id || selectedToolId}`} />
        </div>
      )}
    </>
  );
}

export default LeftSlide;