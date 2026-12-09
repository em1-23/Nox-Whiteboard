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
  context.globalAlpha = toolId === 'highlighter' ? 0.25 : toolId === 'pencil' ? 0.8 : 1;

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
  if (action.text) drawTextAlongPath(context, action);
}

function drawShape(context, action) {
  const { start, end, shape, color, width } = action;
  const shapeWidth = end.x - start.x;
  const shapeHeight = end.y - start.y;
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
}

function getPointAlongPath(points, distance) {
  let traversed = 0;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const segmentLength = Math.hypot(end.x - start.x, end.y - start.y);
    if (traversed + segmentLength >= distance) {
      const progress = segmentLength === 0 ? 0 : (distance - traversed) / segmentLength;
      return {
        x: start.x + (end.x - start.x) * progress,
        y: start.y + (end.y - start.y) * progress,
        angle: Math.atan2(end.y - start.y, end.x - start.x),
      };
    }
    traversed += segmentLength;
  }
  const end = points.at(-1);
  const previous = points.at(-2) || end;
  return {
    x: end.x,
    y: end.y,
    angle: Math.atan2(end.y - previous.y, end.x - previous.x),
  };
}

function drawTextAlongPath(context, action) {
  const points = action.points;
  if (!points?.length || !action.text) return;
  const fontSize = action.fontSize || Math.max(14, action.width * 4);
  context.font = `${fontSize}px Alexandria, sans-serif`;
  context.fillStyle = action.color;

  if (points.length === 1) {
    context.fillText(action.text, points[0].x, points[0].y - action.width);
    return;
  }

  const textWidth = context.measureText(action.text).width;
  const pathLength = points.slice(1).reduce(
    (length, point, index) => length + Math.hypot(point.x - points[index].x, point.y - points[index].y),
    0
  );
  if (/[\u0600-\u08ff]/u.test(action.text)) {
    const textCanvas = document.createElement('canvas');
    const textContext = textCanvas.getContext('2d');
    textContext.font = context.font;
    textContext.direction = 'rtl';
    textContext.textAlign = 'center';
    const padding = 3;
    const textHeight = Math.ceil(fontSize * 2);
    textCanvas.width = Math.ceil(textWidth + padding * 2);
    textCanvas.height = textHeight;
    textContext.font = context.font;
    textContext.direction = 'rtl';
    textContext.textAlign = 'center';
    textContext.textBaseline = 'middle';
    textContext.fillStyle = action.color;
    textContext.fillText(action.text, textCanvas.width / 2, textHeight / 2);

    const scale = pathLength > 0 ? Math.min(1, pathLength / textWidth) : 1;
    const renderedWidth = textWidth * scale;
    const startDistance = Math.max(0, (pathLength - renderedWidth) / 2);
    const sliceWidth = 3;
    for (let offset = 0; offset < textWidth; offset += sliceWidth) {
      const sourceWidth = Math.min(sliceWidth, textWidth - offset);
      const distance = startDistance + (offset + sourceWidth / 2) * scale;
      const position = getPointAlongPath(points, Math.min(distance, pathLength));
      const destinationWidth = sourceWidth * scale + 0.5;
      context.save();
      context.translate(position.x, position.y);
      context.rotate(position.angle);
      context.drawImage(
        textCanvas,
        padding + offset,
        0,
        sourceWidth,
        textHeight,
        -destinationWidth / 2,
        -textHeight / 2 - action.width,
        destinationWidth,
        textHeight
      );
      context.restore();
    }
    return;
  }

  let distance = Math.max(0, (pathLength - textWidth) / 2);

  for (const character of action.text) {
    const characterWidth = context.measureText(character).width;
    const position = getPointAlongPath(points, Math.min(distance + characterWidth / 2, pathLength));
    context.save();
    context.translate(position.x, position.y);
    context.rotate(position.angle);
    context.fillText(character, -characterWidth / 2, -Math.max(action.width, fontSize * 0.15));
    context.restore();
    distance += characterWidth;
  }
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
  element.setAttribute('opacity', selected ? '0.95' : action.toolId === 'highlighter' ? '0.35' : action.toolId === 'pencil' ? '0.8' : '1');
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
  if (object.type === 'stroke') {
    const strokeWidth = object.toolId === 'marker' ? object.width * 2 : object.width;
    if (object.points.length === 1) {
      return Math.hypot(point.x - object.points[0].x, point.y - object.points[0].y) <= tolerance + strokeWidth / 2;
    }
    return object.points.some((start, index) => (
      index > 0 && distanceToSegment(point, start, object.points[index - 1]) <= tolerance + strokeWidth / 2
    ));
  }

  if (object.type === 'shape') {
    const minX = Math.min(object.start.x, object.end.x) - tolerance;
    const maxX = Math.max(object.start.x, object.end.x) + tolerance;
    const minY = Math.min(object.start.y, object.end.y) - tolerance;
    const maxY = Math.max(object.start.y, object.end.y) + tolerance;
    return point.x >= minX && point.x <= maxX && point.y >= minY && point.y <= maxY;
  }

  const width = Math.max(object.fontSize, object.text.length * object.fontSize * 0.6);
  return point.x >= object.point.x - tolerance
    && point.x <= object.point.x + width + tolerance
    && point.y >= object.point.y - object.fontSize - tolerance
    && point.y <= object.point.y + tolerance;
}

function Home() {
  const canvasRef = useRef(null);
  const drawingRef = useRef(null);
  const previewPathRef = useRef(null);
  const selectionPathRef = useRef(null);
  const textPathRef = useRef(null);
  const objectsRef = useRef([]);
  const historyRef = useRef([]);
  const nextObjectIdRef = useRef(0);
  const selectedObjectRef = useRef(null);
  const textEditRef = useRef(null);
  const textDraftRef = useRef('');
  const [activeTool, setActiveTool] = useState(null);
  const [activeColor, setActiveColor] = useState(
    () => getComputedStyle(document.documentElement).getPropertyValue('--BackgroundColor').trim() || '#14213d'
  );
  const [brushWidth, setBrushWidth] = useState(5);
  const [undoCount, setUndoCount] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [selectedObject, setSelectedObject] = useState(null);
  const [textDraft, setTextDraft] = useState('');
  const [isEditingLineText, setIsEditingLineText] = useState(false);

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

  const selectObject = (object) => {
    selectedObjectRef.current = object;
    setSelectedObject(object);
    textDraftRef.current = object?.text || '';
    setTextDraft(textDraftRef.current);
    setIsEditingLineText(false);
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
    selectObject(object);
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

  const finishTextEdit = () => {
    const edit = textEditRef.current;
    if (!edit) return;
    const object = objectsRef.current.find((item) => item.id === edit.id);
    const text = textDraftRef.current;
    textEditRef.current = null;
    if (object) {
      const updated = { ...object, text };
      objectsRef.current = objectsRef.current.map((item) => item.id === edit.id ? updated : item);
      selectObject(updated);
      redraw();
    }
    if (object && text !== edit.before) {
      recordCommand({
        type: 'update',
        id: edit.id,
        before: { text: edit.before },
        after: { text },
      });
    }
    setIsEditingLineText(false);
  };

  const handleTextChange = (event) => {
    const object = selectedObjectRef.current;
    if (!object || object.type !== 'stroke') return;
    if (!textEditRef.current || textEditRef.current.id !== object.id) {
      textEditRef.current = { id: object.id, before: object.text || '' };
      if (object.text) {
        const clearedObject = { ...object, text: '' };
        objectsRef.current = objectsRef.current.map((item) => item.id === object.id ? clearedObject : item);
        selectedObjectRef.current = clearedObject;
        setSelectedObject(clearedObject);
        redraw();
      }
    }
    textDraftRef.current = event.target.value;
    setTextDraft(event.target.value);
    setIsEditingLineText(true);
  };

  const deleteSelectedObject = () => {
    const object = selectedObjectRef.current;
    if (!object) return;
    finishTextEdit();
    const index = objectsRef.current.findIndex((item) => item.id === object.id);
    if (index < 0) return;
    objectsRef.current = objectsRef.current.filter((item) => item.id !== object.id);
    recordCommand({ type: 'delete', object, index });
    selectObject(null);
    redraw();
  };

  const undo = useCallback(() => {
    finishTextEdit();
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
    if (selectedObject) {
      const path = selectedObject.type === 'stroke' ? getActionPath(selectedObject) : '';
      textPathRef.current?.setAttribute('d', path);
    }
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
    if (!activeTool) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const context = canvasRef.current.getContext('2d');
    const point = getCanvasPoint(event);
    const toolId = activeTool.parentId || activeTool.id;
    if (toolId === 'arrow-pointer') {
      const target = [...objectsRef.current].reverse().find(
        (object) => isPointOnObject(object, point, 10 / zoom)
      );
      selectObject(target || null);
      drawingRef.current = target
        ? { type: 'move', object: target, start: point, moved: false }
        : null;
      if (!target) redraw();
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
      context.globalAlpha = drawing.toolId === 'highlighter' ? 0.25 : drawing.toolId === 'pencil' ? 0.8 : 1;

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
      };
      drawShape(canvasRef.current.getContext('2d'), action);
      commitObject(action);
      updateOverlayPath(previewPathRef.current, null);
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
    } else if (drawing?.type === 'move') {
      drawing.lastClientX = event.clientX;
      drawing.lastClientY = event.clientY;
      finishMove(drawing);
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
      [name]: name === 'width' || name === 'fontSize' ? Number(value) : value,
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
            <defs>
              <path ref={textPathRef} id="whiteboard-line-text-path" />
            </defs>
            {isEditingLineText && selectedObject?.type === 'stroke' && (
              <text
                className="line-text-preview"
                fill={selectedObject.color}
                fontSize={selectedObject.fontSize || Math.max(14, selectedObject.width * 4)}
                direction={/[\u0600-\u08ff]/u.test(textDraft) ? 'rtl' : 'ltr'}
                unicodeBidi="plaintext"
                dy={-Math.max(selectedObject.width, (selectedObject.fontSize || 14) * 0.15)}
              >
                <textPath
                  href="#whiteboard-line-text-path"
                  startOffset="50%"
                  textAnchor="middle"
                >
                  {textDraft}
                </textPath>
              </text>
            )}
          </svg>
        </div>
      </main>
      {selectedObject && (
        <section
          className="selection-editor"
          aria-label="تنسيق العنصر المحدد"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <strong>{selectedObject.type === 'shape' ? 'تنسيق الشكل' : 'تنسيق الخط'}</strong>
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
          {selectedObject.type === 'stroke' && (
            <>
              <label>
                كتابة على المسار
                <input
                  type="text"
                  value={textDraft}
                  onChange={handleTextChange}
                  onBlur={finishTextEdit}
                  placeholder="اكتب على الخط"
                  aria-label="الكتابة على مسار الخط"
                />
              </label>
              <label>
                حجم النص
                <input
                  type="range"
                  name="fontSize"
                  min="12"
                  max="128"
                  value={selectedObject.fontSize || Math.max(14, selectedObject.width * 4)}
                  onChange={updateSelectedStyle}
                  aria-label="حجم النص على الخط"
                />
              </label>
            </>
          )}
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
