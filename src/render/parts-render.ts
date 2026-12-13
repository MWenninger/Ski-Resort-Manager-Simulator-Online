// Kleine Bausteine für die Darstellung: gefärbte Boxen und Pyramiden, die zu einer
// einzigen Geometrie pro Lift zusammengefasst werden (wenige Zeichenaufrufe).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const UP = new THREE.Vector3(0, 1, 0);

function paint(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

export class PartBuilder {
  private readonly parts: THREE.BufferGeometry[] = [];

  /** Box mit Mittelpunkt `center`, Kantenlängen `size` (x, y, z), Drehung um die Höhenachse und wahlweise um die Querachse (`pitch`, wie `rbox`). */
  box(center: THREE.Vector3, size: THREE.Vector3, yaw: number, color: number, pitch = 0): void {
    const geometry = new THREE.BoxGeometry(size.x, size.y, size.z);
    const rotation = pitch === 0 ? new THREE.Quaternion().setFromAxisAngle(UP, yaw) : new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    geometry.applyMatrix4(
      new THREE.Matrix4().compose(center, rotation, new THREE.Vector3(1, 1, 1)),
    );
    this.parts.push(paint(geometry, new THREE.Color(color)));
  }

  /** Box zwischen zwei Punkten (z. B. ein Seil) mit quadratischem Querschnitt `thickness`. */
  beam(from: THREE.Vector3, to: THREE.Vector3, thickness: number, color: number): void {
    const length = from.distanceTo(to);
    const geometry = new THREE.BoxGeometry(thickness, thickness, length);
    const middle = from.clone().add(to).multiplyScalar(0.5);
    const rotation = new THREE.Matrix4().lookAt(from, to, UP);
    const matrix = new THREE.Matrix4().makeTranslation(middle.x, middle.y, middle.z).multiply(rotation);
    geometry.applyMatrix4(matrix);
    this.parts.push(paint(geometry, new THREE.Color(color)));
  }

  /** Vierseitige Pyramide (Dach): Grundfläche width × length, Mitte der Grundfläche bei `base`. */
  roof(base: THREE.Vector3, width: number, length: number, height: number, yaw: number, color: number): void {
    // Kegel mit 4 Seiten: nach 45°-Drehung ein Quadrat mit Seitenlänge 1.
    const geometry = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4);
    geometry.rotateY(Math.PI / 4);
    geometry.translate(0, 0.5, 0);
    geometry.applyMatrix4(
      new THREE.Matrix4().compose(
        base,
        new THREE.Quaternion().setFromAxisAngle(UP, yaw),
        new THREE.Vector3(width, height, length),
      ),
    );
    this.parts.push(paint(geometry, new THREE.Color(color)));
  }

  /** Liegende Scheibe (Umlenkrad): Achse senkrecht, Mitte bei `center`. */
  disc(center: THREE.Vector3, radius: number, thickness: number, color: number): void {
    const geometry = new THREE.CylinderGeometry(radius, radius, thickness, 10);
    geometry.translate(center.x, center.y, center.z);
    this.parts.push(paint(geometry, new THREE.Color(color)));
  }

  /** Rolle mit waagerechter Achse quer zur Fahrtrichtung (Drehung `yaw` um die Höhenachse), Länge entlang der Achse. */
  roller(center: THREE.Vector3, radius: number, length: number, yaw: number, color: number): void {
    const geometry = new THREE.CylinderGeometry(radius, radius, length, 6);
    geometry.rotateZ(Math.PI / 2);
    geometry.applyMatrix4(
      new THREE.Matrix4().compose(center, new THREE.Quaternion().setFromAxisAngle(UP, yaw), new THREE.Vector3(1, 1, 1)),
    );
    this.parts.push(paint(geometry, new THREE.Color(color)));
  }

  /**
   * Box mit abgerundeten Kanten (Radius `radius`), gedreht um die Höhenachse (`yaw`) und die Querachse (`pitch`).
   * `segments` bestimmt die Rundung und die Dreiecke: 1 = abgeschrägte Kante (108 Dreiecke), 2 = 300, 3 = 588;
   * Fahrzeuge, Autos und Figuren gibt es zu Tausenden, deshalb ist 1 der Standard.
   */
  rbox(center: THREE.Vector3, size: THREE.Vector3, radius: number, color: number, yaw = 0, pitch = 0, segments = 1): void {
    const r = Math.min(radius, size.x / 2 - 1e-3, size.y / 2 - 1e-3, size.z / 2 - 1e-3);
    const geometry = new RoundedBoxGeometry(size.x, size.y, size.z, segments, Math.max(0.01, r));
    const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    geometry.applyMatrix4(new THREE.Matrix4().compose(center, rotation, new THREE.Vector3(1, 1, 1)));
    this.parts.push(paint(geometry, new THREE.Color(color)));
  }

  /** Rohr zwischen zwei Punkten mit Radius `r0` am Anfang und `r1` am Ende (Konus möglich). */
  tube(from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number, color: number, segments = 8): void {
    const length = from.distanceTo(to);
    const geometry = new THREE.CylinderGeometry(r1, r0, length, segments, 1);
    const direction = to.clone().sub(from).normalize();
    const rotation = new THREE.Quaternion().setFromUnitVectors(UP, direction);
    const middle = from.clone().add(to).multiplyScalar(0.5);
    geometry.applyMatrix4(new THREE.Matrix4().compose(middle, rotation, new THREE.Vector3(1, 1, 1)));
    this.parts.push(paint(geometry, new THREE.Color(color)));
  }

  /** Ellipsoid (Kugel mit drei Halbachsen `radii`), z. B. für gewölbte Dächer. */
  ellipsoid(center: THREE.Vector3, radii: THREE.Vector3, color: number, yaw = 0, segments = 12): void {
    const geometry = new THREE.SphereGeometry(1, segments, Math.max(4, Math.round(segments / 2)));
    geometry.applyMatrix4(
      new THREE.Matrix4().compose(center, new THREE.Quaternion().setFromAxisAngle(UP, yaw), radii),
    );
    this.parts.push(paint(geometry, new THREE.Color(color)));
  }

  /**
   * Gewölbe: Zylinderausschnitt mit waagerechter Achse in Richtung `yaw` (Länge `length`), Halbachsen `radiusX` (quer) und
   * `radiusY` (Höhe), Winkelbereich um den Scheitel (`arc`, Bogenmaß). Mitte der Achse bei `center`. Doppelseitig gedacht.
   */
  vault(center: THREE.Vector3, length: number, radiusX: number, radiusY: number, arc: number, color: number, yaw = 0, segments = 14): void {
    const geometry = new THREE.CylinderGeometry(1, 1, length, segments, 1, true, Math.PI - arc / 2, arc);
    // Zylinderachse (y) in die Blickrichtung (z) legen; der Scheitel (θ = π) zeigt danach nach oben (+y).
    geometry.rotateX(Math.PI / 2);
    geometry.scale(radiusX, radiusY, 1);
    geometry.applyMatrix4(
      new THREE.Matrix4().compose(center, new THREE.Quaternion().setFromAxisAngle(UP, yaw), new THREE.Vector3(1, 1, 1)),
    );
    this.parts.push(paint(geometry, new THREE.Color(color)));
  }

  /** Beliebige fertige Geometrie (z. B. Giebeldreieck) einfärben und hinzufügen; die Geometrie gehört danach dem Builder. */
  add(geometry: THREE.BufferGeometry, color: number): void {
    this.parts.push(paint(geometry, new THREE.Color(color)));
  }

  /** Alles zu einer Geometrie verschmelzen und die Einzelteile freigeben. */
  build(): THREE.BufferGeometry {
    // Gerundete Kästen sind nicht indiziert, die übrigen Bausteine schon: vor dem Verschmelzen alles angleichen.
    const flat = this.parts.map((part) => (part.index ? part.toNonIndexed() : part));
    const merged = mergeGeometries(flat, false);
    for (const part of this.parts) part.dispose();
    for (const part of flat) part.dispose();
    this.parts.length = 0;
    if (!merged) throw new Error('Lift-Geometrie konnte nicht erzeugt werden');
    return merged;
  }
}
