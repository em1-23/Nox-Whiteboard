import React, { useState, useEffect, useRef } from 'react';

function LeftSlide({ onToolChange, onColorChange, brushWidth, onBrushWidthChange, zoom }) {
  const [activeTool, setActiveTool] = useState(null);
  const [cursorAvailable, setCursorAvailable] = useState(false);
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

  useEffect(() => {
    onToolChange?.(activeTool);
  }, [activeTool, onToolChange]);

  useEffect(() => {
    onColorChange?.(activeColor);
  }, [activeColor, onColorChange]);

  const Icons = [
    { id: "arrow-pointer" },
    { id: "pen-fancy" },
    { id: "marker" },
    { id: "pencil" },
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
    { id: "highlighter" },
    { id: "palette", inline: colors },
  ];

  useEffect(() => {
    const hasTouchInput = navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;
    setCursorAvailable(!hasTouchInput);
  }, []);

  useEffect(() => {
    const shouldHideSystemCursor = Boolean(activeTool && cursorAvailable);
    document.documentElement.classList.toggle('whiteboard-tool-active', shouldHideSystemCursor);

    return () => {
      document.documentElement.classList.remove('whiteboard-tool-active');
    };
  }, [activeTool, cursorAvailable]);

  useEffect(() => {
    if (!cursorAvailable) return undefined;
    let frameId = 0;

    const handlePointerMove = (event) => {
      if (event.pointerType === 'touch') return;
      pointerPositionRef.current = { x: event.clientX, y: event.clientY };
      if (frameId) return;
      frameId = window.requestAnimationFrame(() => {
        const cursor = cursorRef.current;
        if (cursor) {
          const { x, y } = pointerPositionRef.current;
          cursor.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
        }
        frameId = 0;
      });
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      if (frameId) window.cancelAnimationFrame(frameId);
    };
  }, [cursorAvailable]);

  useEffect(() => {
    const cursor = cursorRef.current;
    if (!activeTool || !cursor || !cursorAvailable) return;
    const { x, y } = pointerPositionRef.current;
    cursor.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
  }, [activeTool, cursorAvailable]);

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
  const previewSize = Math.max(1, previewWidth * zoom * (selectedToolId === 'marker' ? 2 : 1));
  const previewHeight = Math.max(1, previewWidth * zoom);
  const isSelectionTool = selectedToolId === 'arrow-pointer';
  const isShapeTool = selectedToolId === 'shapes';
  const previewShape = isShapeTool ? activeTool.selectedShape?.id : null;
  const isBlockTool = selectedToolId === 'marker' || selectedToolId === 'highlighter';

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

      {activeTool && cursorAvailable && (
        <div
          ref={cursorRef}
          className={[
            'floatingicon',
            isSelectionTool ? 'cursor-select' : '',
            isShapeTool ? `cursor-shape cursor-shape-${previewShape}` : '',
            isBlockTool ? 'cursor-block' : '',
            selectedToolId === 'heading' ? 'cursor-text' : '',
          ].filter(Boolean).join(' ')}
          style={{
            width: `${previewSize}px`,
            height: `${previewHeight}px`,
            backgroundColor: isShapeTool || selectedToolId === 'heading' ? 'transparent' : activeColor,
            borderColor: activeColor,
            color: activeColor,
            opacity: selectedToolId === 'highlighter' ? 0.35 : selectedToolId === 'pencil' ? 0.8 : 1,
          }}
          aria-hidden="true"
        >
          {isSelectionTool && <i className="fa-solid fa-arrow-pointer" />}
        </div>
      )}
    </>
  );
}

export default LeftSlide;