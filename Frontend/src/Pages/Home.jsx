import { useCallback, useEffect, useRef, useState } from 'react';
import Header from './Header';
import LeftSlide from './LeftSlide';

const BOARD_SIZE = 2000;
const PDF_PAGE_SIZE = 842;
const MAX_UNDO_STEPS = 50;

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function createPdfBlob(canvas) {
  const jpegBlob = await new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('تعذر تجهيز صورة السبورة لملف PDF.'));
    }, 'image/jpeg', 0.92);
  });
  const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
  const encoder = new TextEncoder();
  const imageObject = [
    encoder.encode(
      `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
    ),
    jpegBytes,
    encoder.encode('\nendstream'),
  ];
  const content = `q ${PDF_PAGE_SIZE} 0 0 ${PDF_PAGE_SIZE} 0 0 cm /Im0 Do Q`;
  const objects = [
    encoder.encode('<< /Type /Catalog /Pages 2 0 R >>'),
    encoder.encode('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    encoder.encode(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_PAGE_SIZE} ${PDF_PAGE_SIZE}] ` +
      '/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>'
    ),
    imageObject,
    encoder.encode(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`),
  ];
  const parts = [encoder.encode('%PDF-1.4\n')];
  const offsets = [0];
  let byteLength = parts[0].length;

  objects.forEach((object, index) => {
    offsets.push(byteLength);
    const body = Array.isArray(object) ? object : [object];
    const prefix = encoder.encode(`${index + 1} 0 obj\n`);
    const suffix = encoder.encode('\nendobj\n');
    parts.push(prefix, ...body, suffix);
    byteLength += prefix.length + body.reduce((length, part) => length + part.length, 0) + suffix.length;
  });

  const xrefOffset = byteLength;
  const xref = [
    `xref\n0 ${objects.length + 1}\n`,
    '0000000000 65535 f \n',
    ...offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`,
  ].join('');
  parts.push(encoder.encode(xref));
  return new Blob(parts, { type: 'application/pdf' });
}

function drawStroke(context, action) {
  const { points, color, width, toolId } = action;
  const strokeWidth = toolId === 'marker' ? width * 2 : width;
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineWidth = strokeWidth;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.setLineDash(action.lineStyle === 'dashed' ? [strokeWidth * 3, strokeWidth * 2] : []);
  context.globalAlpha = toolId === 'pencil' ? 0.8 : 1;

  if (points.length === 1) {
    context.beginPath();
    context.arc(points[0].x, points[0].y, Math.max(strokeWidth / 2, 0.5), 0, Math.PI * 2);
    context.fill();
  } else {
    context.beginPath();
    context.moveTo(points[0].x, points[0].y);
    for (let index = 1; index < points.length; index += 1) {
      context.lineTo(points[index].x, points[index].y);
    }
    context.stroke();
  }

  context.globalAlpha = 1;
  context.setLineDash([]);
}

function drawShape(context, action) {
  const { start, end, shape, color, width } = action;
  const shapeWidth = end.x - start.x;
  const shapeHeight = end.y - start.y;
  const centerX = start.x + shapeWidth / 2;
  const centerY = start.y + shapeHeight / 2;
  context.save();
  context.translate(centerX, centerY);
  context.rotate((action.rotation || 0) * Math.PI / 180);
  context.translate(-centerX, -centerY);
  context.beginPath();
  context.strokeStyle = color;
  context.lineWidth = width;
  context.setLineDash(action.lineStyle === 'dashed' ? [width * 3, width * 2] : []);

  if (shape === 'circle') {
    context.ellipse(
      start.x + shapeWidth / 2,
      start.y + shapeHeight / 2,
      Math.abs(shapeWidth / 2),
      Math.abs(shapeHeight / 2),
      0,
      0,
      Math.PI * 2
    );
  } else if (shape === 'play') {
    context.moveTo(start.x, start.y);
    context.lineTo(end.x, start.y + shapeHeight / 2);
    context.lineTo(start.x, end.y);
    context.closePath();
  } else {
    context.rect(start.x, start.y, shapeWidth, shapeHeight);
  }

  context.stroke();
  context.setLineDash([]);
  context.restore();
}

function drawAction(context, action) {
  if (action.type === 'stroke') {
    drawStroke(context, action);
  } else if (action.type === 'shape') {
    drawShape(context, action);
  } else {
    context.fillStyle = action.color;
    context.font = `${action.fontSize}px Alexandria, sans-serif`;
    context.fillText(action.text, action.point.x, action.point.y);
  }
}

function fillBoard(canvas) {
  const context = canvas.getContext('2d');
  context.fillStyle = getComputedStyle(document.documentElement)
    .getPropertyValue('--Color')
    .trim() || '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
}

function redrawBoard(canvas, objects, excludeId) {
  fillBoard(canvas);
  const context = canvas.getContext('2d');
  objects.forEach((object) => {
    if (object.id !== excludeId) drawAction(context, object);
  });
}

function getActionPath(action) {
  if (action.type === 'stroke') {
    return action.points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ');
  }
  if (action.type === 'shape') {
    const width = action.end.x - action.start.x;
    const height = action.end.y - action.start.y;
    if (action.shape === 'circle') {
      const radiusX = Math.abs(width / 2);
      const radiusY = Math.abs(height / 2);
      const centerX = action.start.x + width / 2;
      const centerY = action.start.y + height / 2;
      return `M${centerX - radiusX} ${centerY} A${radiusX} ${radiusY} 0 1 0 ${centerX + radiusX} ${centerY} A${radiusX} ${radiusY} 0 1 0 ${centerX - radiusX} ${centerY}`;
    }
    if (action.shape === 'play') {
      return `M${action.start.x} ${action.start.y} L${action.end.x} ${action.start.y + height / 2} L${action.start.x} ${action.end.y} Z`;
    }
    return `M${action.start.x} ${action.start.y} h${width} v${height} h${-width} Z`;
  }
  const width = Math.max(action.fontSize, action.text.length * action.fontSize * 0.6);
  return `M${action.point.x} ${action.point.y - action.fontSize} h${width} v${action.fontSize} h${-width} Z`;
}

function updateOverlayPath(element, action, selected = false) {
  if (!element) return;
  element.setAttribute('d', action ? getActionPath(action) : '');
  if (!action) return;
  const strokeWidth = action.toolId === 'marker' ? action.width * 2 : action.width;
  element.setAttribute('stroke', selected ? 'var(--SpecialColor)' : action.color);
  element.setAttribute('stroke-width', String(selected ? Math.max(strokeWidth + 3, 5) : strokeWidth));
  element.setAttribute('stroke-dasharray', selected ? '8 6' : action.lineStyle === 'dashed' ? `${strokeWidth * 3} ${strokeWidth * 2}` : '');
  element.setAttribute('opacity', selected ? '0.95' : action.toolId === 'pencil' ? '0.8' : '1');
  if (action.type === 'shape') {
    const centerX = (action.start.x + action.end.x) / 2;
    const centerY = (action.start.y + action.end.y) / 2;
    element.setAttribute('transform', `rotate(${action.rotation || 0} ${centerX} ${centerY})`);
  } else {
    element.removeAttribute('transform');
  }
}

function translateObject(object, dx, dy) {
  const translated = { ...object };
  if (object.points) {
    translated.points = object.points.map((point) => ({ x: point.x + dx, y: point.y + dy }));
  }
  if (object.start) translated.start = { x: object.start.x + dx, y: object.start.y + dy };
  if (object.end) translated.end = { x: object.end.x + dx, y: object.end.y + dy };
  if (object.point) translated.point = { x: object.point.x + dx, y: object.point.y + dy };
  return translated;
}

function distanceToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  const progress = lengthSquared === 0
    ? 0
    : Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (start.x + progress * dx), point.y - (start.y + progress * dy));
}

function isPointOnObject(object, point, tolerance) {
  if (object.toolId === 'eraser') return false;
  if (object.type === 'stroke') {
    const strokeWidth = object.toolId === 'marker' ? object.width * 2 : object.width;
    if (object.points.length === 1) {
      return Math.hypot(point.x - object.points[0].x, point.y - object.points[0].y) <= tolerance + strokeWidth / 2;
    }
    return object.points.some((start, index) => (
      index > 0 && distanceToSegment(point, start, object.points[index - 1]) <= tolerance + strokeWidth / 2
    ));
  }
  if (object.type === 'text') {
    const width = Math.max(object.fontSize, object.text.length * object.fontSize * 0.6);
    return point.x >= object.point.x - tolerance
      && point.x <= object.point.x + width + tolerance
      && point.y >= object.point.y - object.fontSize - tolerance
      && point.y <= object.point.y + tolerance;
  }
  if (object.type !== 'shape') return false;
  const centerX = (object.start.x + object.end.x) / 2;
  const centerY = (object.start.y + object.end.y) / 2;
  const angle = -(object.rotation || 0) * Math.PI / 180;
  const dx = point.x - centerX;
  const dy = point.y - centerY;
  const localPoint = {
    x: centerX + dx * Math.cos(angle) - dy * Math.sin(angle),
    y: centerY + dx * Math.sin(angle) + dy * Math.cos(angle),
  };
  const minX = Math.min(object.start.x, object.end.x) - tolerance;
  const maxX = Math.max(object.start.x, object.end.x) + tolerance;
  const minY = Math.min(object.start.y, object.end.y) - tolerance;
  const maxY = Math.max(object.start.y, object.end.y) + tolerance;
  return localPoint.x >= minX && localPoint.x <= maxX && localPoint.y >= minY && localPoint.y <= maxY;
}

function Home() {
  const canvasRef = useRef(null);
  const drawingRef = useRef(null);
  const redrawFrameRef = useRef(0);
  const previewPathRef = useRef(null);
  const selectionPathRef = useRef(null);
  const objectsRef = useRef([]);
  const historyRef = useRef([]);
  const nextObjectIdRef = useRef(0);
  const selectedObjectRef = useRef(null);
  const [activeTool, setActiveTool] = useState(null);
  const [activeColor, setActiveColor] = useState(
    () => getComputedStyle(document.documentElement).getPropertyValue('--BackgroundColor').trim() || '#14213d'
  );
  const [brushWidth, setBrushWidth] = useState(5);
  const [undoCount, setUndoCount] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [selectedObject, setSelectedObject] = useState(null);

  const handleToolChange = useCallback((tool) => setActiveTool(tool), []);
  const handleColorChange = useCallback((color) => setActiveColor(color), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || canvas.dataset.initialized === 'true') return;

    canvas.width = BOARD_SIZE;
    canvas.height = BOARD_SIZE;
    fillBoard(canvas);
    canvas.dataset.initialized = 'true';
  }, []);

  const getCanvasPoint = (event) => {
    const canvas = canvasRef.current;
    const bounds = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * (canvas.width / bounds.width),
      y: (event.clientY - bounds.top) * (canvas.height / bounds.height),
    };
  };

  const redraw = (excludeId) => {
    redrawBoard(canvasRef.current, objectsRef.current, excludeId);
  };

  const scheduleRedraw = () => {
    if (redrawFrameRef.current) return;
    redrawFrameRef.current = window.requestAnimationFrame(() => {
      redrawFrameRef.current = 0;
      redraw();
    });
  };

  useEffect(() => () => {
    if (redrawFrameRef.current) window.cancelAnimationFrame(redrawFrameRef.current);
  }, []);

  const selectObject = (object) => {
    if (object?.type !== 'shape') object = null;
    selectedObjectRef.current = object;
    setSelectedObject(object);
  };

  const recordCommand = (command) => {
    historyRef.current = [...historyRef.current, command].slice(-MAX_UNDO_STEPS);
    setUndoCount(historyRef.current.length);
  };

  const commitObject = (action, alreadyDrawn = true) => {
    const object = { ...action, id: ++nextObjectIdRef.current };
    objectsRef.current = [...objectsRef.current, object];
    if (!alreadyDrawn) drawAction(canvasRef.current.getContext('2d'), object);
    recordCommand({ type: 'add', id: object.id });
    selectObject(object.type === 'shape' ? object : null);
    return object;
  };

  const updateObject = (id, changes, record = true) => {
    const index = objectsRef.current.findIndex((object) => object.id === id);
    if (index < 0) return null;
    const current = objectsRef.current[index];
    const before = Object.fromEntries(Object.keys(changes).map((key) => [key, current[key]]));
    const updated = { ...current, ...changes };
    objectsRef.current = objectsRef.current.map((object, objectIndex) => (
      objectIndex === index ? updated : object
    ));
    if (record) recordCommand({ type: 'update', id, before, after: changes });
    selectObject(updated);
    redraw();
    return updated;
  };

  const deleteSelectedObject = () => {
    const object = selectedObjectRef.current;
    if (!object) return;
    const index = objectsRef.current.findIndex((item) => item.id === object.id);
    if (index < 0) return;
    objectsRef.current = objectsRef.current.filter((item) => item.id !== object.id);
    recordCommand({ type: 'delete', object, index });
    selectObject(null);
    redraw();
  };

  const undo = useCallback(() => {
    const command = historyRef.current.at(-1);
    if (!command) return;
    historyRef.current = historyRef.current.slice(0, -1);

    if (command.type === 'add') {
      objectsRef.current = objectsRef.current.filter((object) => object.id !== command.id);
    } else if (command.type === 'update') {
      objectsRef.current = objectsRef.current.map((object) => (
        object.id === command.id ? { ...object, ...command.before } : object
      ));
    } else if (command.type === 'move') {
      objectsRef.current = objectsRef.current.map((object) => (
        object.id === command.id ? translateObject(object, -command.dx, -command.dy) : object
      ));
    } else if (command.type === 'delete') {
      objectsRef.current = [
        ...objectsRef.current.slice(0, command.index),
        command.object,
        ...objectsRef.current.slice(command.index),
      ];
    } else if (command.type === 'erase-objects') {
      objectsRef.current = command.objectsBefore;
    }

    setUndoCount(historyRef.current.length);
    const selectedId = selectedObjectRef.current?.id
      ?? (command.type === 'delete' ? command.object.id : null);
    selectObject(objectsRef.current.find((object) => object.id === selectedId) || null);
    redraw();
    updateOverlayPath(previewPathRef.current, null);
  }, []);

  useEffect(() => {
    updateOverlayPath(selectionPathRef.current, selectedObject, true);
    updateOverlayPath(previewPathRef.current, null);
  }, [selectedObject]);

  useEffect(() => {
    const handleUndoShortcut = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        undo();
      }
    };

    window.addEventListener('keydown', handleUndoShortcut);
    return () => window.removeEventListener('keydown', handleUndoShortcut);
  }, [undo]);

  const handlePointerDown = (event) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const context = canvasRef.current.getContext('2d');
    const point = getCanvasPoint(event);
    const toolId = activeTool?.parentId || activeTool?.id;

    if (!activeTool) {
      const target = [...objectsRef.current].reverse().find(
        (object) => object.type === 'shape' && isPointOnObject(object, point, 10 / zoom)
      );
      selectObject(target || null);
      drawingRef.current = target
        ? { type: 'move', object: target, start: point, moved: false }
        : null;
      return;
    }

    if (toolId === 'broom') {
      selectObject(null);
      drawingRef.current = {
        type: 'erase-objects',
        objectsBefore: objectsRef.current,
        removed: new Set(),
        last: point,
      };
      return;
    }

    if (toolId === 'eraser') {
      selectObject(null);
      const action = {
        type: 'stroke',
        points: [point],
        toolId: 'eraser',
        color: getComputedStyle(document.documentElement).getPropertyValue('--Color').trim() || '#ffffff',
        width: brushWidth,
        lineStyle: 'solid',
      };
      drawingRef.current = { ...action, type: 'area-eraser', last: point };
      drawStroke(context, action);
      return;
    }

    selectObject(null);
    const width = toolId === 'pen-fancy' ? 1 : brushWidth;

    drawingRef.current = {
      type: toolId === 'shapes' ? 'shape' : toolId === 'heading' ? 'text' : 'stroke',
      last: point,
      start: point,
      points: [point],
      toolId,
      shape: activeTool.selectedShape?.id,
      color: activeColor,
      width,
      lineStyle: 'solid',
    };

    if (drawingRef.current.type === 'stroke') {
      drawStroke(context, drawingRef.current);
    }
  };

  const handlePointerMove = (event) => {
    const drawing = drawingRef.current;
    if (!drawing) return;
    const point = getCanvasPoint(event);

    if (drawing.type === 'move') {
      const dx = point.x - drawing.start.x;
      const dy = point.y - drawing.start.y;
      if (!drawing.moved && Math.hypot(dx, dy) < 0.5) return;
      if (!drawing.moved) redraw(drawing.object.id);
      drawing.moved = true;
      const movedObject = translateObject(drawing.object, dx, dy);
      updateOverlayPath(previewPathRef.current, movedObject);
      updateOverlayPath(selectionPathRef.current, movedObject, true);
      return;
    }

    if (drawing.type === 'shape') {
      updateOverlayPath(previewPathRef.current, { ...drawing, end: point });
      return;
    }

    if (drawing.type === 'stroke') {
      const context = canvasRef.current.getContext('2d');
      const width = drawing.toolId === 'marker' ? drawing.width * 2 : drawing.width;
      context.strokeStyle = drawing.color;
      context.lineWidth = width;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.globalAlpha = drawing.toolId === 'pencil' ? 0.8 : 1;

      const samples = event.getCoalescedEvents?.() || [event];
      context.beginPath();
      context.moveTo(drawing.last.x, drawing.last.y);
      for (const sample of samples) {
        const samplePoint = getCanvasPoint(sample);
        const distance = Math.hypot(samplePoint.x - drawing.last.x, samplePoint.y - drawing.last.y);
        if (distance < 0.5) continue;
        context.lineTo(samplePoint.x, samplePoint.y);
        drawing.points.push(samplePoint);
        drawing.last = samplePoint;
      }
      context.stroke();
      context.globalAlpha = 1;
    }

    if (drawing.type === 'area-eraser') {
      const context = canvasRef.current.getContext('2d');
      const action = {
        ...drawing,
        type: 'stroke',
        points: drawing.points,
      };
      const samples = event.getCoalescedEvents?.() || [event];
      for (const sample of samples) {
        const samplePoint = getCanvasPoint(sample);
        if (Math.hypot(samplePoint.x - drawing.last.x, samplePoint.y - drawing.last.y) < 0.5) continue;
        context.beginPath();
        context.moveTo(drawing.last.x, drawing.last.y);
        context.lineTo(samplePoint.x, samplePoint.y);
        context.strokeStyle = drawing.color;
        context.lineWidth = drawing.width;
        context.lineCap = 'round';
        context.lineJoin = 'round';
        context.stroke();
        drawing.points.push(samplePoint);
        drawing.last = samplePoint;
      }
    }

    if (drawing.type === 'erase-objects') {
      const samples = event.getCoalescedEvents?.() || [event];
      let erasedSomething = false;
      for (const sample of samples) {
        const samplePoint = getCanvasPoint(sample);
        const hit = objectsRef.current.filter((object) => (
          isPointOnObject(object, samplePoint, Math.max(brushWidth, 10) / zoom)
        ));
        if (hit.length) {
          for (const object of hit) drawing.removed.add(object.id);
          objectsRef.current = objectsRef.current.filter((object) => !drawing.removed.has(object.id));
          erasedSomething = true;
        }
      }
      if (erasedSomething) scheduleRedraw();
    }
  };

  const finishMove = (drawing) => {
    if (!drawing.moved) return;
    const end = getCanvasPoint({ clientX: drawing.lastClientX, clientY: drawing.lastClientY });
    const dx = end.x - drawing.start.x;
    const dy = end.y - drawing.start.y;
    const movedObject = translateObject(drawing.object, dx, dy);
    objectsRef.current = objectsRef.current.map((object) => (
      object.id === movedObject.id ? movedObject : object
    ));
    recordCommand({ type: 'move', id: movedObject.id, dx, dy });
    selectObject(movedObject);
    redraw();
  };

  const handlePointerUp = (event) => {
    const drawing = drawingRef.current;
    if (!drawing) return;

    if (drawing.type === 'move') {
      drawing.lastClientX = event.clientX;
      drawing.lastClientY = event.clientY;
      finishMove(drawing);
      updateOverlayPath(previewPathRef.current, null);
    } else if (drawing.type === 'shape') {
      const action = {
        type: 'shape',
        start: drawing.start,
        end: getCanvasPoint(event),
        shape: drawing.shape,
        color: drawing.color,
        width: drawing.width,
        lineStyle: drawing.lineStyle,
        toolId: drawing.toolId,
        rotation: 0,
      };
      drawShape(canvasRef.current.getContext('2d'), action);
      commitObject(action);
      updateOverlayPath(previewPathRef.current, null);
    } else if (drawing.type === 'area-eraser') {
      handlePointerMove(event);
      commitObject({
        type: 'stroke',
        points: drawing.points,
        toolId: 'eraser',
        color: drawing.color,
        width: drawing.width,
        lineStyle: 'solid',
      });
    } else if (drawing.type === 'erase-objects') {
      handlePointerMove(event);
      const removedIds = drawing.removed;
      const removedObjects = drawing.objectsBefore
        .map((object, index) => ({ object, index }))
        .filter(({ object }) => removedIds.has(object.id));
      if (removedObjects.length) {
        if (redrawFrameRef.current) {
          window.cancelAnimationFrame(redrawFrameRef.current);
          redrawFrameRef.current = 0;
        }
        redraw();
        recordCommand({ type: 'erase-objects', objectsBefore: drawing.objectsBefore });
      }
    } else if (drawing.type === 'stroke') {
      handlePointerMove(event);
      const action = {
        type: 'stroke',
        points: drawing.points,
        toolId: drawing.toolId,
        color: drawing.color,
        width: drawing.width,
        lineStyle: drawing.lineStyle,
      };
      commitObject(action);
    } else if (drawing.type === 'text') {
      const text = window.prompt('اكتب النص المراد إضافته إلى السبورة');
      if (text) {
        const action = {
          type: 'text',
          text,
          point: drawing.start,
          color: drawing.color,
          width: drawing.width,
          toolId: drawing.toolId,
          lineStyle: drawing.lineStyle,
          fontSize: Math.max(24, drawing.width * 8),
        };
        drawAction(canvasRef.current.getContext('2d'), action);
        commitObject(action);
      }
    } else {
      return;
    }

    drawingRef.current = null;
  };

  const handlePointerCancel = (event) => {
    const drawing = drawingRef.current;
    if (drawing?.type === 'stroke') {
      commitObject({
        type: 'stroke',
        points: drawing.points,
        toolId: drawing.toolId,
        color: drawing.color,
        width: drawing.width,
        lineStyle: drawing.lineStyle,
      });
    } else if (drawing?.type === 'area-eraser') {
      commitObject({
        type: 'stroke',
        points: drawing.points,
        toolId: 'eraser',
        color: drawing.color,
        width: drawing.width,
        lineStyle: 'solid',
      });
    } else if (drawing?.type === 'move') {
      drawing.lastClientX = event.clientX;
      drawing.lastClientY = event.clientY;
      finishMove(drawing);
    } else if (drawing?.type === 'erase-objects') {
      if (drawing.removed.size) {
        if (redrawFrameRef.current) {
          window.cancelAnimationFrame(redrawFrameRef.current);
          redrawFrameRef.current = 0;
        }
        redraw();
        recordCommand({ type: 'erase-objects', objectsBefore: drawing.objectsBefore });
      }
    }
    drawingRef.current = null;
    updateOverlayPath(previewPathRef.current, null);
  };

  const downloadPng = () => {
    canvasRef.current.toBlob((blob) => {
      if (!blob) {
        window.alert('تعذر إنشاء صورة السبورة. حاول مرة أخرى.');
        return;
      }
      downloadBlob(blob, 'nox-whiteboard.png');
    }, 'image/png');
  };

  const downloadPdf = async () => {
    try {
      downloadBlob(await createPdfBlob(canvasRef.current), 'nox-whiteboard.pdf');
    } catch (error) {
      console.error('PDF export failed:', error);
      window.alert('تعذر تنزيل ملف PDF. حاول مرة أخرى.');
    }
  };

  const updateZoom = (change) => {
    setZoom((current) => Math.min(2, Math.max(0.1, Number((current + change).toFixed(2)))));
  };

  const updateSelectedStyle = (event) => {
    const { name, value } = event.target;
    updateObject(selectedObject.id, {
      [name]: name === 'width' || name === 'rotation' ? Number(value) : value,
    });
  };

  const updateSelectedDimension = (dimension, value) => {
    if (!selectedObject || selectedObject.type !== 'shape') return;
    const numericValue = Math.min(BOARD_SIZE, Math.max(1, Number(value)));
    const coordinate = dimension === 'width' ? 'x' : 'y';
    const currentSize = selectedObject.end[coordinate] - selectedObject.start[coordinate];
    const direction = Math.sign(currentSize) || 1;
    updateObject(selectedObject.id, {
      end: {
        ...selectedObject.end,
        [coordinate]: selectedObject.start[coordinate] + numericValue * direction,
      },
    });
  };

  return (
    <>
      <Header />
      <LeftSlide
        onToolChange={handleToolChange}
        onColorChange={handleColorChange}
        brushWidth={brushWidth}
        onBrushWidthChange={setBrushWidth}
        zoom={zoom}
      />
      <main className="board-viewport" aria-label="مساحة السبورة">
        <div
          className="board-stage"
          style={{ width: `${BOARD_SIZE * zoom}px`, height: `${BOARD_SIZE * zoom}px` }}
        >
          <canvas
            ref={canvasRef}
            className="board-canvas"
            width={BOARD_SIZE}
            height={BOARD_SIZE}
            aria-label="سبورة للرسم"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
          />
          <svg
            className="board-overlay"
            viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path ref={previewPathRef} className="preview-path" />
            <path ref={selectionPathRef} className="selection-path" />
          </svg>
        </div>
      </main>
      {selectedObject && (
        <section
          className="selection-editor"
          aria-label="تنسيق العنصر المحدد"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <strong>تنسيق الشكل</strong>
          <label>
            اللون
            <input
              type="color"
              name="color"
              value={selectedObject.color}
              onChange={updateSelectedStyle}
              aria-label="لون العنصر"
            />
          </label>
          <label>
            السمك
            <input
              type="range"
              name="width"
              min="1"
              max="100"
              value={selectedObject.width}
              onChange={updateSelectedStyle}
              aria-label="سمك العنصر"
            />
            <output>{selectedObject.width}px</output>
          </label>
          <label>
            الخط
            <select
              name="lineStyle"
              value={selectedObject.lineStyle || 'solid'}
              onChange={updateSelectedStyle}
              aria-label="نمط الخط"
            >
              <option value="solid">متصل</option>
              <option value="dashed">متقطع</option>
            </select>
          </label>
          <label>
            العرض
            <input
              type="number"
              min="1"
              max={BOARD_SIZE}
              value={Math.round(Math.abs(selectedObject.end.x - selectedObject.start.x))}
              onChange={(event) => updateSelectedDimension('width', event.target.value)}
              aria-label="عرض الشكل"
            />
          </label>
          <label>
            الارتفاع
            <input
              type="number"
              min="1"
              max={BOARD_SIZE}
              value={Math.round(Math.abs(selectedObject.end.y - selectedObject.start.y))}
              onChange={(event) => updateSelectedDimension('height', event.target.value)}
              aria-label="ارتفاع الشكل"
            />
          </label>
          <label>
            الدوران
            <input
              type="range"
              min="-180"
              max="180"
              value={selectedObject.rotation || 0}
              onChange={updateSelectedStyle}
              name="rotation"
              aria-label="دوران الشكل"
            />
            <output>{selectedObject.rotation || 0}°</output>
          </label>
          <button type="button" onClick={deleteSelectedObject}>
            <i className="fa-solid fa-trash" aria-hidden="true" />
            حذف
          </button>
          <button type="button" onClick={() => selectObject(null)} aria-label="إلغاء تحديد العنصر">
            إلغاء التحديد
          </button>
        </section>
      )}
      <div className="board-controls" aria-label="أدوات السبورة">
        <button type="button" onClick={undo} disabled={undoCount === 0} aria-label="تراجع">
          <i className="fa-solid fa-rotate-left" aria-hidden="true" />
          تراجع
        </button>
        <span className="control-divider" aria-hidden="true" />
        <button type="button" onClick={downloadPng}>
          <i className="fa-solid fa-image" aria-hidden="true" />
          تنزيل PNG
        </button>
        <button type="button" onClick={downloadPdf}>
          <i className="fa-solid fa-file-pdf" aria-hidden="true" />
          تنزيل PDF
        </button>
        <span className="control-divider" aria-hidden="true" />
        <button type="button" onClick={() => updateZoom(-0.05)} aria-label="تصغير السبورة">
          <i className="fa-solid fa-minus" aria-hidden="true" />
        </button>
        <span className="zoom-level">{Math.round(zoom * 100)}%</span>
        <button type="button" onClick={() => updateZoom(0.05)} aria-label="تكبير السبورة">
          <i className="fa-solid fa-plus" aria-hidden="true" />
        </button>
      </div>
    </>
  );
}

export default Home;
