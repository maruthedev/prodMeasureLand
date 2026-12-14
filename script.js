'use strict';

/* ==========================================================================
 * Constants
 * ========================================================================== */

const DEG = Math.PI / 180;
const VERTEX_NAMES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

/** Vietnamese names of the supported polygon types, by side count. */
const POLYGON_NAMES = {
  3: 'Tam giác', 4: 'Tứ giác', 5: 'Ngũ giác', 6: 'Lục giác', 8: 'Bát giác'
};

const TOLERANCE = {
  /** Max |Σ angles − (n−2)·180°| accepted when every angle is entered. */
  angleSumDeg: 2,
  /** Relative closure error (|e| / perimeter) above which data is rejected. */
  closureReject: 0.05,
  /** Relative closure error above which a precision warning is shown. */
  closureWarn: 0.005,
  /** Relative spread of P→vertex distances still treated as "equidistant". */
  equidistant: 0.005
};

const COLORS = {
  background: '#f8f9ff',
  ink: '#0f172a',
  muted: '#6b7280',
  edge: '#2563eb',
  edgeDim: 'rgba(71, 85, 105, 0.12)',
  edgeSelected: '#0d6efd',
  fill: 'rgba(37, 99, 235, 0.10)',
  fillDim: 'rgba(90, 103, 120, 0.035)',
  vertex: '#0d3b91',
  vertexDim: 'rgba(71, 85, 105, 0.28)',
  center: '#dc2626',
  centerText: '#991b1b',
  radius: 'rgba(220, 38, 38, 0.62)',
  projection: '#d97706',
  projectionText: '#92400e',
  labelBg: 'rgba(255, 255, 255, 0.92)'
};

const FONT_FAMILY = '"DM Sans", "Segoe UI", sans-serif';

/* ==========================================================================
 * Geometry
 * ========================================================================== */

class Geometry {
  static distance(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  static midpoint(a, b) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  /** Closest point to `point` on segment [start, end]. */
  static projectToSegment(point, start, end) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared === 0) return { x: start.x, y: start.y };

    const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
    return { x: start.x + t * dx, y: start.y + t * dy };
  }

  static distanceToSegment(point, start, end) {
    return Geometry.distance(point, Geometry.projectToSegment(point, start, end));
  }

  static circumcenter(a, b, c) {
    const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
    if (Math.abs(d) < 1e-9) {
      throw new ValidationError('Ba đỉnh thẳng hàng, không thể xác định điểm cách đều.');
    }
    const a2 = a.x * a.x + a.y * a.y;
    const b2 = b.x * b.x + b.y * b.y;
    const c2 = c.x * c.x + c.y * c.y;
    return {
      x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d,
      y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d
    };
  }

  /**
   * Least-squares circle center (Kåsa fit) through ≥3 points.
   * Exact circumcenter when the points are concyclic.
   */
  static bestFitCircleCenter(points) {
    const n = points.length;
    const cx = points.reduce((sum, p) => sum + p.x, 0) / n;
    const cy = points.reduce((sum, p) => sum + p.y, 0) / n;

    // Solve for x² + y² + Dx + Ey + F = 0 on centered coordinates.
    let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, sxz = 0, syz = 0, sz = 0;
    points.forEach((p) => {
      const x = p.x - cx;
      const y = p.y - cy;
      const z = x * x + y * y;
      sxx += x * x; sxy += x * y; syy += y * y;
      sx += x; sy += y;
      sxz += x * z; syz += y * z; sz += z;
    });

    const [D, E] = Geometry.solve3x3(
      [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]],
      [-sxz, -syz, -sz]
    );
    return { x: cx - D / 2, y: cy - E / 2 };
  }

  /** Cramer's rule for a 3×3 linear system. */
  static solve3x3(m, rhs) {
    const det = (a) => (
      a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1])
      - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
      + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0])
    );
    const base = det(m);
    if (Math.abs(base) < 1e-12) {
      throw new ValidationError('Các đỉnh suy biến, không thể xác định điểm cách đều.');
    }
    return [0, 1, 2].map((col) => det(m.map((row, r) => row.map((value, c) => (c === col ? rhs[r] : value)))) / base);
  }

  /** Shoelace formula; positive for counter-clockwise vertices. */
  static signedArea(vertices) {
    return vertices.reduce((sum, p, i) => {
      const q = vertices[(i + 1) % vertices.length];
      return sum + (p.x * q.y - q.x * p.y);
    }, 0) / 2;
  }

  /** Ray casting; points on the boundary count as inside. */
  static containsPoint(vertices, point, epsilon = 1e-7) {
    let inside = false;
    for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i, i += 1) {
      const a = vertices[i];
      const b = vertices[j];
      if (Geometry.distanceToSegment(point, a, b) < epsilon) return true;
      const crosses = (a.y > point.y) !== (b.y > point.y)
        && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
      if (crosses) inside = !inside;
    }
    return inside;
  }
}

class ValidationError extends Error {}

/* ==========================================================================
 * Polygon model
 * ========================================================================== */

class Polygon {
  /** @param {{x:number,y:number}[]} vertices counter-clockwise, model units (m) */
  constructor(vertices, names) {
    this.vertices = vertices;
    this.names = names;
  }

  get count() {
    return this.vertices.length;
  }

  get sides() {
    return this.vertices.map((start, index) => {
      const nextIndex = (index + 1) % this.count;
      const end = this.vertices[nextIndex];
      return {
        index,
        name: `${this.names[index]}${this.names[nextIndex]}`,
        start,
        end,
        startName: this.names[index],
        endName: this.names[nextIndex],
        length: Geometry.distance(start, end)
      };
    });
  }

  get angleNames() {
    return this.names.map((name, i) => (
      `${this.names[(i - 1 + this.count) % this.count]}${name}${this.names[(i + 1) % this.count]}`
    ));
  }

  get area() {
    return Math.abs(Geometry.signedArea(this.vertices));
  }

  get perimeter() {
    return this.sides.reduce((sum, side) => sum + side.length, 0);
  }

  /** Interior angles in degrees (assumes a simple polygon). */
  get interiorAngles() {
    const orientation = Math.sign(Geometry.signedArea(this.vertices)) || 1;
    return this.vertices.map((vertex, i) => {
      const prev = this.vertices[(i - 1 + this.count) % this.count];
      const next = this.vertices[(i + 1) % this.count];
      const v1 = { x: prev.x - vertex.x, y: prev.y - vertex.y };
      const v2 = { x: next.x - vertex.x, y: next.y - vertex.y };
      let angle = Math.atan2(v1.x * v2.y - v1.y * v2.x, v1.x * v2.x + v1.y * v2.y) / DEG;
      angle *= -orientation;
      return angle < 0 ? angle + 360 : angle;
    });
  }

  contains(point) {
    return Geometry.containsPoint(this.vertices, point);
  }

  nearestSide(point) {
    return this.sides
      .map((side) => ({ ...side, distance: Geometry.distanceToSegment(point, side.start, side.end) }))
      .reduce((best, side) => (side.distance < best.distance ? side : best));
  }
}

/* ==========================================================================
 * Solvers — one per polygon type
 * ========================================================================== */

/**
 * Base solver. Input shape: { sides: number[], angles: number[] } where
 * unfilled values are NaN. Subclasses build the polygon and locate P.
 */
class PolygonSolver {
  constructor(count) {
    this.count = count;
    this.names = VERTEX_NAMES.slice(0, count);
  }

  get sideNames() {
    return this.names.map((name, i) => `${name}${this.names[(i + 1) % this.count]}`);
  }

  /** Angle names like ABC = angle at vertex B between rays BA and BC. */
  get angleNames() {
    return this.names.map((name, i) => {
      const prev = this.names[(i - 1 + this.count) % this.count];
      const next = this.names[(i + 1) % this.count];
      return `${prev}${name}${next}`;
    });
  }

  get angleSum() {
    return (this.count - 2) * 180;
  }

  /** Minimum number of interior angles the user must enter. */
  get requiredAngles() {
    return 0;
  }

  get label() {
    return `${this.count} cạnh`;
  }

  static isFilled(value) {
    return Number.isFinite(value) && value > 0;
  }

  /** Human-readable reason the input is incomplete, or null when ready. */
  getMissingReason(input) {
    const missingSides = input.sides.filter((v) => !PolygonSolver.isFilled(v)).length;
    if (missingSides > 0) {
      return `Cần nhập đủ ${this.count} cạnh (còn thiếu ${missingSides}).`;
    }
    const filledAngles = input.angles.filter(PolygonSolver.isFilled).length;
    if (filledAngles < this.requiredAngles) {
      return `Cần nhập ít nhất ${this.requiredAngles} góc trong (đã có ${filledAngles}). Góc còn lại sẽ được suy ra từ tổng ${this.angleSum}°.`;
    }
    return null;
  }

  /** @returns {{ vertices: object[], notes: string[], warnings: string[] }} */
  buildShape() {
    throw new Error('buildShape() must be implemented by subclass');
  }

  /** @returns {{x:number,y:number}} */
  findCenter() {
    throw new Error('findCenter() must be implemented by subclass');
  }

  /** Shape for live preview, or null if the input cannot produce one yet. */
  tryBuildPolygon(input) {
    if (this.getMissingReason(input)) return null;
    try {
      return new Polygon(this.buildShape(input).vertices, this.names);
    } catch (error) {
      if (error instanceof ValidationError) return null;
      throw error;
    }
  }

  solve(input) {
    const missing = this.getMissingReason(input);
    if (missing) throw new ValidationError(missing);

    const { vertices, notes, warnings } = this.buildShape(input);
    const polygon = new Polygon(vertices, this.names);
    const center = this.findCenter(polygon);

    const vertexDistances = polygon.vertices.map((vertex, i) => ({
      name: this.names[i],
      value: Geometry.distance(center, vertex)
    }));
    const values = vertexDistances.map((row) => row.value);
    const radius = values.reduce((sum, v) => sum + v, 0) / values.length;
    const spread = Math.max(...values) - Math.min(...values);
    const isEquidistant = spread / radius <= TOLERANCE.equidistant;

    if (!isEquidistant) {
      warnings.push(
        `Đa giác không nội tiếp được đường tròn: không có điểm cách đều tuyệt đối các đỉnh. `
        + `P là điểm gần cách đều nhất (chênh lệch khoảng cách tối đa ${Format.meter(spread)}).`
      );
    }

    return {
      solver: this,
      polygon,
      center,
      radius,
      spread,
      isEquidistant,
      inside: polygon.contains(center),
      vertexDistances,
      sideDistances: polygon.sides.map((side) => ({
        name: side.name,
        value: Geometry.distanceToSegment(center, side.start, side.end)
      })),
      inputSides: input.sides.slice(),
      notes,
      warnings
    };
  }
}

class TriangleSolver extends PolygonSolver {
  constructor() {
    super(3);
  }

  get label() {
    return '3 cạnh · Tam giác';
  }

  buildShape(input) {
    const [ab, bc, ca] = input.sides;
    if (!(ab + bc > ca && ab + ca > bc && bc + ca > ab)) {
      throw new ValidationError('Ba độ dài cạnh này không tạo thành một tam giác hợp lệ. Vui lòng kiểm tra lại dữ liệu.');
    }
    // A at origin, B on +x axis, C above → counter-clockwise.
    const x = (ca * ca + ab * ab - bc * bc) / (2 * ab);
    const y = Math.sqrt(Math.max(0, ca * ca - x * x));
    return {
      vertices: [{ x: 0, y: 0 }, { x: ab, y: 0 }, { x, y }],
      notes: [],
      warnings: []
    };
  }

  findCenter(polygon) {
    const [a, b, c] = polygon.vertices;
    return Geometry.circumcenter(a, b, c);
  }
}

/**
 * Convex n-gon (n ≥ 4) from all side lengths plus at least n−1 interior
 * angles. The shape is built as a closed traverse: walk the sides in order,
 * turning by each exterior angle, then distribute the misclosure over the
 * legs proportionally to their length (Bowditch / compass rule) — the
 * standard adjustment for land-survey traverses.
 */
class TraverseSolver extends PolygonSolver {
  get requiredAngles() {
    return this.count - 1;
  }

  get label() {
    return `${this.count} cạnh · ${POLYGON_NAMES[this.count] || 'Đa giác'}`;
  }

  /** Validates angles and fills in / balances them so Σ = (n−2)·180°. */
  resolveAngles(rawAngles, notes) {
    const angles = rawAngles.map((v) => (PolygonSolver.isFilled(v) ? v : null));

    angles.forEach((angle, i) => {
      if (angle !== null && angle >= 180) {
        throw new ValidationError(`Góc ${this.angleNames[i]} = ${Format.degree(angle)} không hợp lệ. Mỗi góc trong của đa giác lồi phải nhỏ hơn 180°.`);
      }
    });

    const known = angles.filter((a) => a !== null);
    const knownSum = known.reduce((sum, a) => sum + a, 0);

    if (known.length === this.count) {
      const diff = knownSum - this.angleSum;
      if (Math.abs(diff) > TOLERANCE.angleSumDeg) {
        throw new ValidationError(
          `Tổng các góc trong là ${Format.degree(knownSum)}, lệch ${Format.degree(Math.abs(diff))} so với ${this.angleSum}°. `
          + `Vui lòng kiểm tra lại số đo góc (sai số cho phép ±${TOLERANCE.angleSumDeg}°).`
        );
      }
      if (Math.abs(diff) > 1e-9) {
        notes.push(`Sai số khép góc ${Format.degree(diff)} được chia đều cho ${this.count} góc.`);
      }
      return angles.map((a) => a - diff / this.count);
    }

    const missingIndex = angles.indexOf(null);
    const derived = this.angleSum - knownSum;
    if (derived <= 0 || derived >= 180) {
      throw new ValidationError(
        `Góc ${this.angleNames[missingIndex]} suy ra = ${Format.degree(derived)} không hợp lệ `
        + `(tổng các góc trong phải bằng ${this.angleSum}° và mỗi góc nhỏ hơn 180°).`
      );
    }
    notes.push(`Góc ${this.angleNames[missingIndex]} được suy ra: ${this.angleSum}° − ${Format.degree(knownSum)} = ${Format.degree(derived)}.`);
    angles[missingIndex] = derived;
    return angles;
  }

  buildShape(input) {
    const notes = [];
    const warnings = [];
    const angles = this.resolveAngles(input.angles, notes);
    const sides = input.sides;

    // Leg vectors: start along +x from A, turn left by the exterior angle at
    // each subsequent vertex (counter-clockwise traverse).
    let heading = 0;
    const legs = sides.map((length, i) => {
      if (i > 0) heading += (180 - angles[i]) * DEG;
      return { x: length * Math.cos(heading), y: length * Math.sin(heading) };
    });

    const misclosure = legs.reduce((sum, leg) => ({ x: sum.x + leg.x, y: sum.y + leg.y }), { x: 0, y: 0 });
    const perimeter = sides.reduce((sum, s) => sum + s, 0);
    const closureError = Math.hypot(misclosure.x, misclosure.y);
    const relativeError = closureError / perimeter;

    if (relativeError > TOLERANCE.closureReject) {
      throw new ValidationError(
        `Số đo cạnh và góc không khép kín (sai số khép ${Format.meter(closureError)}, `
        + `${Format.percent(relativeError)} chu vi). Vui lòng kiểm tra lại dữ liệu đo đạc.`
      );
    }
    if (relativeError > TOLERANCE.closureWarn) {
      warnings.push(
        `Sai số khép hình ${Format.meter(closureError)} (${Format.ratio(relativeError)}) khá lớn; `
        + 'kết quả đã được bình sai nhưng nên kiểm tra lại số đo.'
      );
    } else if (closureError > 1e-6) {
      notes.push(`Sai số khép hình ${Format.meter(closureError)} (${Format.ratio(relativeError)}) đã được bình sai theo chiều dài cạnh.`);
    }

    // Bowditch adjustment.
    const vertices = [{ x: 0, y: 0 }];
    for (let i = 0; i < this.count - 1; i += 1) {
      const weight = sides[i] / perimeter;
      const prev = vertices[i];
      vertices.push({
        x: prev.x + legs[i].x - misclosure.x * weight,
        y: prev.y + legs[i].y - misclosure.y * weight
      });
    }

    // With many sides, pushing the misclosure onto short legs can fold the
    // shape; the result must still be a convex counter-clockwise polygon.
    const folded = vertices.findIndex((vertex, i) => {
      const prev = vertices[(i - 1 + this.count) % this.count];
      const next = vertices[(i + 1) % this.count];
      const cross = (vertex.x - prev.x) * (next.y - vertex.y) - (vertex.y - prev.y) * (next.x - vertex.x);
      return cross <= 0;
    });
    if (folded !== -1) {
      throw new ValidationError(
        `Sau khi bình sai, góc ${this.angleNames[folded]} không còn là góc lồi (hình bị méo hoặc tự cắt). `
        + 'Vui lòng kiểm tra lại số đo cạnh và góc.'
      );
    }

    return { vertices, notes, warnings };
  }

  findCenter(polygon) {
    return Geometry.bestFitCircleCenter(polygon.vertices);
  }
}

const SOLVERS = {
  3: new TriangleSolver(),
  4: new TraverseSolver(4),
  5: new TraverseSolver(5),
  6: new TraverseSolver(6),
  8: new TraverseSolver(8)
};

/* ==========================================================================
 * Formatting
 * ========================================================================== */

class Format {
  /** Fixed decimals with a comma as the decimal separator (Vietnamese style). */
  static decimal(value, digits) {
    // Round, then drop trailing zeros: 3.000 → "3", 5.120 → "5,12".
    const fixed = Number(value).toFixed(digits);
    const trimmed = fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
    return (trimmed === '-0' ? '0' : trimmed).replace('.', ',');
  }

  /** Parses user input accepting either "," or "." as decimal separator; NaN if empty/invalid. */
  static parse(text) {
    const normalized = String(text).trim().replace(/\s/g, '').replace(',', '.');
    if (normalized === '' || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(normalized)) return NaN;
    return Number(normalized);
  }

  static meter(value) {
    return `${Format.decimal(value, 3)} m`;
  }

  static squareMeter(value) {
    return `${Format.decimal(value, 3)} m²`;
  }

  static degree(value) {
    return `${Format.decimal(value, 1)}°`;
  }

  static percent(value) {
    return `${Format.decimal(value * 100, 2)}%`;
  }

  static ratio(value) {
    return value > 0 ? `1/${Math.round(1 / value).toLocaleString('vi-VN')}` : '0';
  }
}

/* ==========================================================================
 * Input panel (form)
 * ========================================================================== */

class InputPanel {
  constructor({ onInputChange, onCalculate, onReset, onTypeChange }) {
    this.typeSelect = document.getElementById('polygonSides');
    this.sideInputsWrap = document.getElementById('sideInputsWrap');
    this.angleSection = document.getElementById('angleSection');
    this.angleInputsWrap = document.getElementById('angleInputsWrap');
    this.angleHint = document.getElementById('angleHint');
    this.calculateBtn = document.getElementById('calculateBtn');
    this.resetBtn = document.getElementById('resetBtn');
    this.messageBox = document.getElementById('messageBox');

    this.sideInputs = [];
    this.angleInputs = [];
    this.handlers = { onInputChange, onCalculate };

    this.typeSelect.addEventListener('change', () => onTypeChange(Number(this.typeSelect.value)));
    this.calculateBtn.addEventListener('click', onCalculate);
    this.resetBtn.addEventListener('click', onReset);
  }

  get selectedCount() {
    return Number(this.typeSelect.value);
  }

  set selectedCount(count) {
    this.typeSelect.value = String(count);
  }

  render(solver) {
    const sideItems = solver.sideNames.map((name, i) => this.createInput({
      id: `side-${i}`, label: `Cạnh ${name}`, unit: 'm', placeholder: '0,000'
    }));
    this.sideInputsWrap.replaceChildren(...sideItems.map((item) => item.wrapper));
    this.sideInputs = sideItems.map((item) => item.input);

    const needsAngles = solver.requiredAngles > 0;
    this.angleSection.classList.toggle('d-none', !needsAngles);
    this.angleInputs = [];

    if (needsAngles) {
      const items = solver.angleNames.map((name, i) => this.createInput({
        id: `angle-${i}`, label: `Góc ${name}`, unit: '°', placeholder: '0,0'
      }));
      this.angleInputsWrap.replaceChildren(...items.map((item) => item.wrapper));
      this.angleInputs = items.map((item) => item.input);
      this.angleHint.textContent = `Nhập ít nhất ${solver.requiredAngles}/${solver.count} góc trong. `
        + `Tổng các góc trong bằng ${solver.angleSum}°, góc còn thiếu sẽ được suy ra.`;
    } else {
      this.angleInputsWrap.replaceChildren();
    }
  }

  createInput({ id, label, unit, placeholder }) {
    const wrapper = document.createElement('div');
    wrapper.className = 'mb-3';

    const group = document.createElement('div');
    group.className = 'input-group';

    const labelEl = document.createElement('label');
    labelEl.className = 'input-group-text';
    labelEl.htmlFor = id;
    labelEl.textContent = label;

    const input = document.createElement('input');
    // Text input so a comma decimal separator works on every keyboard/locale.
    Object.assign(input, { type: 'text', id, placeholder, className: 'form-control', autocomplete: 'off' });
    input.inputMode = 'decimal';
    input.addEventListener('input', () => this.handlers.onInputChange());
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !this.calculateBtn.disabled) this.handlers.onCalculate();
    });

    const unitEl = document.createElement('span');
    unitEl.className = 'input-group-text';
    unitEl.textContent = unit;

    group.append(labelEl, input, unitEl);
    wrapper.append(group);
    return { wrapper, input };
  }

  read() {
    const toNumber = (input) => Format.parse(input.value);
    return {
      sides: this.sideInputs.map(toNumber),
      angles: this.angleInputs.map(toNumber)
    };
  }

  setCalculateEnabled(enabled) {
    this.calculateBtn.disabled = !enabled;
  }

  showMessage(text, type = 'warning') {
    this.messageBox.textContent = text;
    this.messageBox.className = `alert mt-4 mb-0 alert-${type}`;
  }

  /** Multiple lines rendered as a list. */
  showMessages(lines, type) {
    if (lines.length === 1) {
      this.showMessage(lines[0], type);
      return;
    }
    const list = document.createElement('ul');
    list.className = 'message-list';
    lines.forEach((line) => {
      const item = document.createElement('li');
      item.textContent = line;
      list.append(item);
    });
    this.messageBox.replaceChildren(list);
    this.messageBox.className = `alert mt-4 mb-0 alert-${type}`;
  }

  hideMessage() {
    this.messageBox.textContent = '';
    this.messageBox.className = 'alert mt-4 mb-0 d-none';
  }
}

/* ==========================================================================
 * Canvas renderer
 * ========================================================================== */

class CanvasRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = canvas.width;
    this.height = canvas.height;
    this.labelOffsets = new Map();
    this.hitboxes = [];
    this.drag = null;
    this.scene = {};
    this.bindDragging();
    this.observeSize();
  }

  /** Drawing happens in CSS pixels; the backing store is scaled by DPR for sharpness. */
  get padding() {
    return Math.max(28, Math.min(48, Math.min(this.width, this.height) * 0.08));
  }

  /** Phones get ~2× text; large (expanded) canvases slightly larger text. */
  get textScale() {
    if (window.matchMedia('(max-width: 600px)').matches) return 2;
    return Math.min(1.35, Math.max(1, Math.min(this.width, this.height) / 460));
  }

  observeSize() {
    const resize = () => {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      if (width === this.width && height === this.height && this.canvas.width === Math.round(width * dpr)) return;

      // Keep dragged label offsets proportional to the new size.
      const sx = this.width ? width / this.width : 1;
      const sy = this.height ? height / this.height : 1;
      this.labelOffsets.forEach((offset) => { offset.x *= sx; offset.y *= sy; });

      this.width = width;
      this.height = height;
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.redraw();
    };

    if ('ResizeObserver' in window) {
      new ResizeObserver(resize).observe(this.canvas);
    } else {
      window.addEventListener('resize', resize);
    }
    resize();
  }

  resetLabels() {
    this.labelOffsets.clear();
  }

  /**
   * @param {object} scene
   * @param {Polygon|null} scene.polygon
   * @param {object|null} scene.center
   * @param {number|null} scene.highlightedIndex
   * @param {boolean} scene.sketch  polygon is a placeholder, not to scale
   * @param {string} scene.emptyText
   */
  draw(scene) {
    this.scene = scene;
    const { ctx, width, height } = this;
    this.hitboxes = [];
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, width, height);

    const { polygon, center, highlightedIndex = null, sketch = false } = scene;
    if (!polygon) {
      this.text(scene.emptyText || 'Nhập độ dài các cạnh để xem hình đa giác', width / 2, height / 2, {
        color: COLORS.muted, font: '8px'
      });
      return;
    }

    const transform = this.createTransform(center ? [...polygon.vertices, center] : polygon.vertices);
    const toCanvas = (p) => this.toCanvas(p, transform);
    const points = polygon.vertices.map(toCanvas);
    const focused = highlightedIndex !== null;

    this.drawShape(points, highlightedIndex, sketch);

    if (sketch) {
      this.text('Bản phác họa · chưa đúng tỷ lệ', width / 2, height - 14, { color: COLORS.muted, font: '12px' });
    } else if (!center) {
      this.drawSideLengths(polygon, points);
    }

    if (!focused) {
      points.forEach((point, i) => {
        this.text(polygon.names[i], point.x + 12, point.y - 12, {
          align: 'left', bg: 'rgba(255,255,255,0.7)', key: `vertex:${i}`
        });
      });
    }

    if (center) {
      const centerCanvas = toCanvas(center);
      if (focused) {
        this.drawProjection(polygon, polygon.sides[highlightedIndex], center, toCanvas);
      } else {
        this.drawRadii(polygon, center, centerCanvas, points);
      }
      this.dot(centerCanvas, COLORS.center);
      this.text('P', centerCanvas.x + 9, centerCanvas.y - 9, { color: COLORS.centerText, align: 'left', bg: COLORS.labelBg });
    }
  }

  redraw() {
    this.draw(this.scene);
  }

  drawShape(points, highlightedIndex, sketch) {
    const { ctx } = this;
    const focused = highlightedIndex !== null;

    ctx.beginPath();
    points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = focused ? COLORS.fillDim : COLORS.fill;
    ctx.fill();

    if (sketch) ctx.setLineDash([6, 6]);
    points.forEach((point, i) => {
      const next = points[(i + 1) % points.length];
      const selected = highlightedIndex === i;
      ctx.beginPath();
      ctx.moveTo(point.x, point.y);
      ctx.lineTo(next.x, next.y);
      ctx.strokeStyle = selected ? COLORS.edgeSelected : focused ? COLORS.edgeDim : COLORS.edge;
      ctx.lineWidth = selected ? 4 : focused ? 1.5 : 2;
      ctx.stroke();
    });
    ctx.setLineDash([]);

    if (focused) {
      points.forEach((point, i) => {
        if (i === highlightedIndex || i === (highlightedIndex + 1) % points.length) return;
        this.dot(point, 'rgba(71, 85, 105, 0.16)', 4);
      });
    }
  }

  drawSideLengths(polygon, points) {
    polygon.sides.forEach((side, i) => {
      const start = points[i];
      const end = points[(i + 1) % points.length];
      const mid = Geometry.midpoint(start, end);
      const length = Geometry.distance(start, end) || 1;
      // Outward normal for a counter-clockwise polygon in y-down canvas space.
      const nx = (end.y - start.y) / length;
      const ny = -(end.x - start.x) / length;
      this.text(`${side.name} = ${Format.meter(side.length)}`, mid.x + nx * 16, mid.y + ny * 16 + 4, {
        font: 'bold 11px', bg: 'rgba(255,255,255,0.8)', key: `side-length:${i}`
      });
    });
  }

  drawRadii(polygon, center, centerCanvas, points) {
    const { ctx } = this;
    points.forEach((point, i) => {
      ctx.beginPath();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = COLORS.radius;
      ctx.lineWidth = 1.5;
      ctx.moveTo(centerCanvas.x, centerCanvas.y);
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
      ctx.setLineDash([]);

      const mid = Geometry.midpoint(centerCanvas, point);
      const nx = point.y - centerCanvas.y;
      const ny = centerCanvas.x - point.x;
      const len = Math.hypot(nx, ny) || 1;
      const distance = Geometry.distance(center, polygon.vertices[i]);
      this.text(`P${polygon.names[i]} = ${Format.meter(distance)}`, mid.x + (nx / len) * 12, mid.y + (ny / len) * 12, {
        color: COLORS.centerText, font: 'bold 11px', bg: COLORS.labelBg, key: `distance:P${polygon.names[i]}`
      });
    });
  }

  drawProjection(polygon, side, center, toCanvas) {
    const { ctx } = this;
    const projection = Geometry.projectToSegment(center, side.start, side.end);
    const centerCanvas = toCanvas(center);
    const projectionCanvas = toCanvas(projection);
    const startCanvas = toCanvas(side.start);
    const endCanvas = toCanvas(side.end);

    ctx.beginPath();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = COLORS.projection;
    ctx.lineWidth = 2.5;
    ctx.moveTo(centerCanvas.x, centerCanvas.y);
    ctx.lineTo(projectionCanvas.x, projectionCanvas.y);
    ctx.stroke();
    ctx.setLineDash([]);

    [[startCanvas, side.startName, side.index], [endCanvas, side.endName, (side.index + 1) % polygon.count]]
      .forEach(([point, name, index]) => {
        this.dot(point, COLORS.vertex);
        this.text(name, point.x + 9, point.y - 9, { color: COLORS.vertex, align: 'left', bg: COLORS.labelBg, key: `vertex:${index}` });
      });

    this.dot(projectionCanvas, COLORS.projection);
    this.text('H', projectionCanvas.x + 9, projectionCanvas.y - 9, { color: '#b45309', align: 'left', bg: COLORS.labelBg });

    const k = side.index;
    const label = (text, a, b, color, key, dy = -12) => {
      const mid = Geometry.midpoint(a, b);
      this.text(text, mid.x, mid.y + dy, { color, font: 'bold 11px', bg: COLORS.labelBg, key });
    };
    label(`PH = ${Format.meter(Geometry.distance(center, projection))}`, centerCanvas, projectionCanvas, COLORS.projectionText, `distance:PH:${k}`);
    label(`${side.startName}H = ${Format.meter(Geometry.distance(projection, side.start))}`, projectionCanvas, startCanvas, '#1e293b', `distance:startH:${k}`);
    label(`${side.endName}H = ${Format.meter(Geometry.distance(projection, side.end))}`, projectionCanvas, endCanvas, '#1e293b', `distance:endH:${k}`);
    label(`${side.name} = ${Format.meter(side.length)}`, startCanvas, endCanvas, COLORS.vertex, `side-length:${k}`, 22);
  }

  /* ---- primitives ---- */

  createTransform(points) {
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const width = Math.max(Math.max(...xs) - minX, 1e-9);
    const height = Math.max(Math.max(...ys) - minY, 1e-9);
    const { padding } = this;
    const scale = Math.min(
      (this.width - padding * 2) / width,
      (this.height - padding * 2) / height
    );
    // Center the drawing within the canvas.
    const offsetX = (this.width - width * scale) / 2;
    const offsetY = (this.height - height * scale) / 2;
    return { minX, minY, scale, offsetX, offsetY };
  }

  toCanvas(point, t) {
    return {
      x: t.offsetX + (point.x - t.minX) * t.scale,
      y: this.height - t.offsetY - (point.y - t.minY) * t.scale
    };
  }

  dot(point, color, radius = 5) {
    this.ctx.beginPath();
    this.ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
    this.ctx.fillStyle = color;
    this.ctx.fill();
  }

  /** Draws text; if `key` is set, the label becomes draggable. */
  text(content, x, y, { color = COLORS.ink, font = 'bold 12px', align = 'center', bg = null, key = null } = {}) {
    const { ctx } = this;
    const scale = this.textScale;
    const scaledFont = font.replace(/(\d+(?:\.\d+)?)px/, (_, size) => `${Number(size) * scale}px`);
    const fontSize = Number((scaledFont.match(/([\d.]+)px/) || [0, 12])[1]);
    const offset = (key && this.labelOffsets.get(key)) || { x: 0, y: 0 };
    const tx = x + offset.x;
    const ty = y + offset.y;

    ctx.save();
    ctx.font = `${scaledFont} ${FONT_FAMILY}`;
    ctx.textAlign = align;
    const width = ctx.measureText(content).width;
    const padX = 6 * scale;
    const left = align === 'left' ? tx - padX : tx - width / 2 - padX;

    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(left, ty - fontSize, width + padX * 2, fontSize * 1.5);
    }
    ctx.fillStyle = color;
    ctx.fillText(content, tx, ty);
    ctx.restore();

    if (key) {
      this.hitboxes.push({ key, left, right: left + width + padX * 2, top: ty - fontSize * 1.3, bottom: ty + fontSize * 0.6 });
    }
  }

  /* ---- label dragging ---- */

  pointerPosition(event) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (this.width / rect.width),
      y: (event.clientY - rect.top) * (this.height / rect.height)
    };
  }

  hitTest(point) {
    return [...this.hitboxes].reverse().find((box) => (
      point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom
    ));
  }

  bindDragging() {
    const { canvas } = this;

    canvas.addEventListener('pointerdown', (event) => {
      const point = this.pointerPosition(event);
      const box = this.hitTest(point);
      if (!box) return;
      event.preventDefault();
      this.drag = { key: box.key, pointerId: event.pointerId, ...point };
      canvas.setPointerCapture(event.pointerId);
      canvas.style.cursor = 'grabbing';
    });

    canvas.addEventListener('pointermove', (event) => {
      const point = this.pointerPosition(event);
      if (this.drag && this.drag.pointerId === event.pointerId) {
        event.preventDefault();
        const offset = this.labelOffsets.get(this.drag.key) || { x: 0, y: 0 };
        offset.x += point.x - this.drag.x;
        offset.y += point.y - this.drag.y;
        this.labelOffsets.set(this.drag.key, offset);
        Object.assign(this.drag, point);
        this.redraw();
        return;
      }
      canvas.style.cursor = this.hitTest(point) ? 'grab' : 'default';
    });

    const finish = (event) => {
      if (!this.drag || this.drag.pointerId !== event.pointerId) return;
      this.drag = null;
      canvas.style.cursor = 'default';
    };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((type) => canvas.addEventListener(type, finish));
  }
}

/* ==========================================================================
 * Result panel + side picker
 * ========================================================================== */

class ResultPanel {
  constructor({ onSideSelect }) {
    this.card = document.getElementById('resultCard');
    this.summary = document.getElementById('resultSummary');
    this.vertexTable = document.getElementById('vertexDistances');
    this.sideTable = document.getElementById('sideDistances');
    this.sideList = document.getElementById('sideList');
    this.onSideSelect = onSideSelect;
  }

  hide() {
    this.card.classList.add('d-none');
    this.sideList.style.display = 'none';
    this.sideList.replaceChildren();
  }

  render(result, highlightedIndex) {
    this.renderSummary(result, highlightedIndex);
    this.renderTables(result);
    this.renderSideList(result, highlightedIndex);
    this.card.classList.remove('d-none');
  }

  renderSummary(result, highlightedIndex) {
    const { polygon, center, radius, spread, isEquidistant } = result;
    const side = highlightedIndex === null
      ? polygon.nearestSide(center)
      : polygon.sides[highlightedIndex];
    const projection = Geometry.projectToSegment(center, side.start, side.end);
    const sideDescription = highlightedIndex === null ? 'cạnh gần nhất' : `cạnh ${side.name} đang khảo sát`;
    const angles = polygon.interiorAngles
      .map((angle, i) => `∠${polygon.angleNames[i]} = ${Format.degree(angle)}`)
      .join(', ');

    const rows = [
      ['Đa giác', `${polygon.names.join('')} · ${result.solver.label}`],
      ['Diện tích', Format.squareMeter(polygon.area)],
      ['Góc trong', angles],
      [
        'Khoảng cách từ P tới các đỉnh',
        isEquidistant ? Format.meter(radius) : `≈ ${Format.meter(radius)} (chênh lệch ±${Format.meter(spread / 2)})`
      ],
      ['Vị trí P', result.inside ? 'Nằm trong đa giác' : 'Nằm ngoài đa giác'],
      [`Khoảng cách từ P tới ${sideDescription}`, Format.meter(Geometry.distance(center, projection))],
      ['Cạnh được thống kê', side.name],
      [`H đến ${side.startName}`, Format.meter(Geometry.distance(projection, side.start))],
      [`H đến ${side.endName}`, Format.meter(Geometry.distance(projection, side.end))]
    ];

    this.summary.replaceChildren(...rows.map(([label, value], i) => {
      const p = document.createElement('p');
      p.className = i === rows.length - 1 ? 'mb-0' : 'mb-2';
      const strong = document.createElement('strong');
      strong.textContent = `${label}: `;
      p.append(strong, value);
      return p;
    }));
  }

  renderTables(result) {
    const fill = (tbody, rows) => tbody.replaceChildren(...rows.map(({ name, value }) => {
      const tr = document.createElement('tr');
      const nameCell = document.createElement('td');
      const valueCell = document.createElement('td');
      nameCell.textContent = name;
      valueCell.textContent = Format.meter(value);
      tr.append(nameCell, valueCell);
      return tr;
    }));
    fill(this.vertexTable, result.vertexDistances);
    fill(this.sideTable, result.sideDistances);
  }

  renderSideList(result, highlightedIndex) {
    this.sideList.style.display = 'flex';
    this.sideList.replaceChildren(...result.polygon.sides.map((side, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'list-group-item list-group-item-action';
      button.classList.toggle('active', highlightedIndex === index);
      button.setAttribute('aria-pressed', String(highlightedIndex === index));

      const value = document.createElement('span');
      value.className = 'float-end text-muted';
      value.textContent = Format.meter(result.inputSides[index]);
      button.append(side.name, value);

      button.addEventListener('click', () => this.onSideSelect(index));
      return button;
    }));
  }
}

/* ==========================================================================
 * Application controller
 * ========================================================================== */

class MeasureLandApp {
  constructor() {
    this.result = null;
    this.highlightedIndex = null;

    this.inputPanel = new InputPanel({
      onTypeChange: (count) => this.setPolygonType(count),
      onInputChange: () => this.handleInputChange(),
      onCalculate: () => this.calculate(),
      onReset: () => this.reset()
    });
    this.renderer = new CanvasRenderer(document.getElementById('polygonCanvas'));
    this.resultPanel = new ResultPanel({ onSideSelect: (index) => this.toggleSide(index) });
    this.bindExpandToggle();

    this.setPolygonType(this.inputPanel.selectedCount);
  }

  get solver() {
    return SOLVERS[this.inputPanel.selectedCount];
  }

  setPolygonType(count) {
    this.inputPanel.selectedCount = count;
    this.inputPanel.render(SOLVERS[count]);
    this.renderer.resetLabels();
    this.handleInputChange();
  }

  clearResult() {
    this.result = null;
    this.highlightedIndex = null;
    this.resultPanel.hide();
  }

  handleInputChange() {
    this.clearResult();
    const input = this.inputPanel.read();
    const missing = this.solver.getMissingReason(input);
    this.inputPanel.setCalculateEnabled(!missing);
    if (missing) {
      this.inputPanel.showMessage(missing, 'warning');
    } else {
      this.inputPanel.hideMessage();
    }
    this.drawPreview(input);
  }

  drawPreview(input) {
    const solver = this.solver;
    const polygon = solver.tryBuildPolygon(input);
    if (polygon) {
      this.renderer.draw({ polygon });
      return;
    }

    // Sides entered but angles still missing: show a not-to-scale sketch.
    const sidesReady = input.sides.every(PolygonSolver.isFilled);
    if (sidesReady && solver.requiredAngles > 0) {
      this.renderer.draw({ polygon: MeasureLandApp.regularSketch(solver), sketch: true });
      return;
    }

    this.renderer.draw({
      polygon: null,
      emptyText: sidesReady ? 'Dữ liệu hiện tại không dựng được hình' : 'Nhập độ dài các cạnh để xem hình đa giác'
    });
  }

  static regularSketch(solver) {
    const step = (Math.PI * 2) / solver.count;
    const vertices = solver.names.map((_, i) => {
      const angle = -Math.PI / 2 - Math.PI / solver.count + i * step;
      return { x: Math.cos(angle), y: Math.sin(angle) };
    });
    return new Polygon(vertices, solver.names);
  }

  calculate() {
    try {
      this.result = this.solver.solve(this.inputPanel.read());
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      this.clearResult();
      this.inputPanel.showMessage(error.message, 'danger');
      return;
    }

    this.highlightedIndex = null;
    this.renderResult();

    const { inside, isEquidistant, notes, warnings } = this.result;
    const headline = inside
      ? (isEquidistant ? 'Điểm P nằm trong đa giác và cách đều các đỉnh.' : 'Điểm P nằm trong đa giác.')
      : 'CẢNH BÁO: điểm P nằm ngoài đa giác. Hãy kiểm tra lại dữ liệu đo đạc.';
    const type = !inside ? 'danger' : warnings.length ? 'warning' : 'success';
    this.inputPanel.showMessages([headline, ...warnings, ...notes], type);
  }

  toggleSide(index) {
    this.highlightedIndex = this.highlightedIndex === index ? null : index;
    this.renderResult();
  }

  renderResult() {
    const { result, highlightedIndex } = this;
    this.resultPanel.render(result, highlightedIndex);
    this.renderer.draw({ polygon: result.polygon, center: result.center, highlightedIndex });
  }

  reset() {
    this.setPolygonType(3);
  }

  /** Expands the drawing panel to a full-screen view (useful on phones). */
  bindExpandToggle() {
    const panel = document.querySelector('.visual-panel');
    const button = document.getElementById('expandCanvasBtn');
    const setExpanded = (expanded) => {
      panel.classList.toggle('is-expanded', expanded);
      document.body.classList.toggle('canvas-expanded', expanded);
      button.setAttribute('aria-pressed', String(expanded));
      button.textContent = expanded ? '✕ Đóng' : '⤢ Phóng to';
    };
    button.addEventListener('click', () => setExpanded(!panel.classList.contains('is-expanded')));
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && panel.classList.contains('is-expanded')) setExpanded(false);
    });
  }
}

new MeasureLandApp();
