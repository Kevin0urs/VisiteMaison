/**
 * canvasNotes.js
 * Zone de dessin et d'écriture manuscrite compatible tactile, souris et stylet (Pointer Events).
 * Supporte : stylo, surligneur, gomme, couleurs, épaisseur, annuler (undo), effacer.
 */

export class CanvasNotesController {
  constructor(canvas, initialDataUrl, onChange) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onChange = onChange;
    this.tool = 'pen'; // 'pen' | 'highlighter' | 'eraser'
    this.color = '#0f172a';
    this.lineWidth = 3;
    this.isDrawing = false;
    this.history = [];
    this.maxHistory = 20;

    this.resizeCanvas(initialDataUrl);
    this.bindEvents();
  }

  resizeCanvas(initialDataUrl) {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(300, Math.round(rect.width || 680));
    const height = 380;

    this.canvas.width = width * dpr;
    this.canvas.height = height * dpr;
    this.ctx.scale(dpr, dpr);
    this.logicalWidth = width;
    this.logicalHeight = height;

    this.fillBackground();

    if (initialDataUrl) {
      const img = new Image();
      img.onload = () => {
        this.ctx.drawImage(img, 0, 0, width, height);
        this.pushHistory();
      };
      img.src = initialDataUrl;
    } else {
      this.pushHistory();
    }
  }

  fillBackground() {
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.fillStyle = '#ffffff';
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.restore();
  }

  setTool(tool) {
    this.tool = tool;
  }

  setColor(color) {
    this.color = color;
  }

  setLineWidth(width) {
    this.lineWidth = Number(width) || 3;
  }

  pushHistory() {
    if (this.history.length >= this.maxHistory) {
      this.history.shift();
    }
    this.history.push(this.canvas.toDataURL('image/png'));
  }

  undo() {
    if (this.history.length <= 1) return;
    this.history.pop();
    const prev = this.history[this.history.length - 1];
    const img = new Image();
    img.onload = () => {
      this.fillBackground();
      this.ctx.drawImage(img, 0, 0, this.logicalWidth, this.logicalHeight);
      this.emitChange();
    };
    img.src = prev;
  }

  clear() {
    this.fillBackground();
    this.pushHistory();
    this.emitChange();
  }

  emitChange() {
    if (typeof this.onChange === 'function') {
      this.onChange(this.canvas.toDataURL('image/png'));
    }
  }

  getPoint(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    };
  }

  bindEvents() {
    const onDown = (e) => {
      e.preventDefault();
      this.canvas.setPointerCapture(e.pointerId);
      this.isDrawing = true;
      const pt = this.getPoint(e);

      this.ctx.save();
      this.ctx.lineCap = 'round';
      this.ctx.lineJoin = 'round';

      if (this.tool === 'eraser') {
        this.ctx.strokeStyle = '#ffffff';
        this.ctx.lineWidth = this.lineWidth * 4;
        this.ctx.globalAlpha = 1;
      } else if (this.tool === 'highlighter') {
        this.ctx.strokeStyle = this.color === '#0f172a' ? '#facc15' : this.color;
        this.ctx.lineWidth = this.lineWidth * 5;
        this.ctx.globalAlpha = 0.35;
      } else {
        const pressure = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure * 1.4 : 1;
        this.ctx.strokeStyle = this.color;
        this.ctx.lineWidth = Math.max(1.2, this.lineWidth * pressure);
        this.ctx.globalAlpha = 1;
      }

      this.ctx.beginPath();
      this.ctx.moveTo(pt.x, pt.y);
      this.ctx.lineTo(pt.x + 0.01, pt.y + 0.01);
      this.ctx.stroke();
    };

    const onMove = (e) => {
      if (!this.isDrawing) return;
      e.preventDefault();
      const pt = this.getPoint(e);
      this.ctx.lineTo(pt.x, pt.y);
      this.ctx.stroke();
    };

    const onUp = (e) => {
      if (!this.isDrawing) return;
      e.preventDefault();
      this.isDrawing = false;
      this.ctx.closePath();
      this.ctx.restore();
      this.pushHistory();
      this.emitChange();
    };

    this.canvas.addEventListener('pointerdown', onDown);
    this.canvas.addEventListener('pointermove', onMove);
    this.canvas.addEventListener('pointerup', onUp);
    this.canvas.addEventListener('pointercancel', onUp);
  }
}
