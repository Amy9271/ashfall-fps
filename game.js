import * as THREE from './vendor/three.module.min.js';
import { CombatAudio } from './audio.js';

const $ = (id) => document.getElementById(id);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const lerp = (a, b, t) => a + (b - a) * t;
const formatTime = (seconds) => {
  const value = Math.max(0, Math.ceil(seconds));
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
};

const WEAPONS = {
  ar: { name: 'AR-17', caliber: '5.56 × 45 MM', mode: '全自动', mag: 30, reserve: 120, damage: 25, interval: 0.098, reload: 1.85, spread: 0.014, adsSpread: 0.0035, recoil: 0.013, auto: true, range: 180, adsFov: 40 },
  dmr: { name: 'SR-25', caliber: '7.62 × 51 MM', mode: '半自动', mag: 12, reserve: 60, damage: 46, interval: 0.27, reload: 2.25, spread: 0.008, adsSpread: 0.0016, recoil: 0.026, auto: false, range: 240, adsFov: 26 },
  pistol: { name: 'P12', caliber: '9 × 19 MM', mode: '半自动', mag: 12, reserve: 48, damage: 21, interval: 0.19, reload: 1.45, spread: 0.018, adsSpread: 0.005, recoil: 0.018, auto: false, range: 100, adsFov: 28 }
};

const BOT_NAMES = ['Raven-6', '北境猎手', 'Kestrel', '沙暴_09', 'Vulture', 'ROOK-12', '夜行者', 'Ghost-4', '荒原狼', 'Nomad', '幽浮-7', 'Havoc', '冷锋', 'Spectre', '孤星'];
const SUPPLY_SPOTS = [[7, 64], [-9, 40], [19, 27], [-37, 26], [-24, -4], [34, -17], [47, -42], [-52, -43], [-70, -62], [5, -60], [69, 13], [-77, 51], [53, 57], [21, 77]];

function mulberry32(seed) {
  return function random() {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

class AshfallGame {
  constructor() {
    this.canvas = $('game-canvas');
    this.audio = new CombatAudio();
    this.state = 'menu';
    this.primaryType = 'ar';
    this.difficulty = 'normal';
    this.sensitivity = 0.0018;
    this.lastAdsToggle = 0;
    this.isTouch = matchMedia('(pointer: coarse)').matches;
    this.keys = Object.create(null);
    this.mouseDown = false;
    this.triggerQueued = false;
    this.ads = false;
    this.mobileMove = new THREE.Vector2();
    this.menuTime = 0;
    this.hudTimer = 0;
    this.mapTimer = 0;
    this.lastAmmo = -1;
    this.effects = [];
    this.grenades = [];
    this.enemies = [];
    this.enemyHitMeshes = [];
    this.supplies = [];
    this.colliders = [];
    this.obstacleMeshes = [];
    this.mapBuildings = [];
    this.rng = mulberry32(17012026);
    this.tmpVector = new THREE.Vector3();
    this.tmpVector2 = new THREE.Vector3();
    this.raycaster = new THREE.Raycaster();
    this.clock = new THREE.Clock();
    this.bestKills = this.loadNumber('ashfall-best-kills');

    this.setupRenderer();
    this.createMaterials();
    this.buildWorld();
    this.buildWeaponModel();
    this.createScopeLens();
    this.bindEvents();
    this.updateMenuAudioButton();
    this.animate = this.animate.bind(this);
    this.animate();
  }

  loadNumber(key) {
    try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; }
  }

  saveNumber(key, value) {
    try { localStorage.setItem(key, String(value)); } catch { /* Storage may be disabled in private contexts. */ }
  }

  setupRenderer() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance' });
    const gl = this.renderer.getContext();
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName = debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : '';
    this.softwareRenderer = /swiftshader|llvmpipe|software/i.test(rendererName);
    this.renderer.setPixelRatio(this.softwareRenderer ? 0.6 : Math.min(devicePixelRatio, this.isTouch ? 1.25 : 1.6));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = !this.softwareRenderer;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xb7b59b);
    this.scene.fog = new THREE.FogExp2(0xb9b69c, 0.0041);
    this.camera = new THREE.PerspectiveCamera(74, innerWidth / innerHeight, 0.05, 520);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);
    this.world = new THREE.Group();
    this.scene.add(this.world);

    const hemisphere = new THREE.HemisphereLight(0xc7d8d5, 0x66543b, 2.15);
    this.scene.add(hemisphere);
    const sun = new THREE.DirectionalLight(0xffe2ae, 3.1);
    sun.position.set(-75, 105, 45);
    sun.castShadow = true;
    sun.shadow.mapSize.set(this.isTouch ? 1024 : 2048, this.isTouch ? 1024 : 2048);
    sun.shadow.camera.left = -95;
    sun.shadow.camera.right = 95;
    sun.shadow.camera.top = 95;
    sun.shadow.camera.bottom = -95;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 260;
    sun.shadow.bias = -0.0003;
    this.scene.add(sun);

    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(450, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: { topColor: { value: new THREE.Color(0x718f9c) }, bottomColor: { value: new THREE.Color(0xe0cda8) } },
        vertexShader: 'varying vec3 vPosition; void main(){ vPosition=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
        fragmentShader: 'uniform vec3 topColor; uniform vec3 bottomColor; varying vec3 vPosition; void main(){ float h=normalize(vPosition).y; float f=smoothstep(-0.12,0.72,h); gl_FragColor=vec4(mix(bottomColor,topColor,f),1.0); }'
      })
    );
    this.scene.add(sky);

    const sunCanvas = document.createElement('canvas');
    sunCanvas.width = sunCanvas.height = 128;
    const sunContext = sunCanvas.getContext('2d');
    const gradient = sunContext.createRadialGradient(64, 64, 2, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(255,245,205,1)');
    gradient.addColorStop(0.12, 'rgba(255,228,164,.85)');
    gradient.addColorStop(0.35, 'rgba(255,210,135,.2)');
    gradient.addColorStop(1, 'rgba(255,200,120,0)');
    sunContext.fillStyle = gradient;
    sunContext.fillRect(0, 0, 128, 128);
    const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(sunCanvas), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    sunSprite.position.set(-180, 160, -240);
    sunSprite.scale.set(80, 80, 1);
    this.scene.add(sunSprite);
  }

  createScopeLens() {
    this.lensTarget = new THREE.WebGLRenderTarget(1024, 1024, { depthBuffer: true });
    this.lensCamera = new THREE.PerspectiveCamera(WEAPONS.pistol.adsFov, 1, .05, 520);
    this.lensCamera.rotation.order = 'YXZ';
    this.lensMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: { tDiffuse: { value: this.lensTarget.texture } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: [
        'uniform sampler2D tDiffuse;',
        'varying vec2 vUv;',
        'void main(){',
        '  vec2 p = vUv * 2.0 - 1.0;',
        '  float d = length(p);',
        '  if (d > 1.0) discard;',
        '  vec3 color = texture2D(tDiffuse, vUv).rgb;',
        '  color *= mix(0.9, 1.0, smoothstep(1.0, 0.45, d));',
        '  gl_FragColor = vec4(color, 1.0);',
        '}'
      ].join('\n')
    });
    this.lensQuad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.lensMaterial);
    this.lensScene = new THREE.Scene();
    this.lensScene.add(this.lensQuad);
    this.lensOrtho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  lensDiameter() {
    return Math.min(innerWidth, innerHeight) * .74;
  }

  renderScopeLens() {
    const size = this.lensDiameter();
    const pixels = Math.max(256, Math.round(size * Math.min(this.renderer.getPixelRatio(), 1.5)));
    if (this.lensTarget.width !== pixels) this.lensTarget.setSize(pixels, pixels);
    this.lensCamera.position.copy(this.camera.position);
    this.lensCamera.quaternion.copy(this.camera.quaternion);
    this.lensCamera.fov = this.currentWeapon().adsFov;
    this.lensCamera.aspect = 1;
    this.lensCamera.updateProjectionMatrix();
    this.renderer.setRenderTarget(this.lensTarget);
    this.renderer.render(this.scene, this.lensCamera);
    this.renderer.setRenderTarget(null);
    this.lensQuad.scale.set(size / innerWidth * 2, size / innerHeight * 2, 1);
    this.renderer.autoClear = false;
    this.renderer.render(this.lensScene, this.lensOrtho);
    this.renderer.autoClear = true;
  }

  makeTexture(base, fleck, density = 1700) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const context = canvas.getContext('2d');
    context.fillStyle = base;
    context.fillRect(0, 0, 256, 256);
    const random = mulberry32(base.split('').reduce((sum, char) => sum + char.charCodeAt(0), 0) * 991);
    for (let i = 0; i < density; i++) {
      const alpha = random() * 0.22;
      context.fillStyle = `rgba(${fleck},${alpha})`;
      const size = random() * 2.5 + 0.3;
      context.fillRect(random() * 256, random() * 256, size, size);
    }
    for (let i = 0; i < 28; i++) {
      context.strokeStyle = `rgba(${fleck},${random() * 0.08})`;
      context.beginPath();
      context.moveTo(random() * 256, random() * 256);
      context.lineTo(random() * 256, random() * 256);
      context.stroke();
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    return texture;
  }

  createMaterials() {
    const groundTexture = this.makeTexture('#78775a', '40,37,25', 4200);
    groundTexture.repeat.set(30, 30);
    const roadTexture = this.makeTexture('#676452', '29,28,23', 2400);
    roadTexture.repeat.set(2, 40);
    const concreteTexture = this.makeTexture('#a39d83', '54,50,40', 1500);
    concreteTexture.repeat.set(2, 1);
    const metalTexture = this.makeTexture('#787b68', '23,27,20', 1000);
    this.materials = {
      ground: new THREE.MeshStandardMaterial({ map: groundTexture, roughness: 1, color: 0xc3bea0 }),
      road: new THREE.MeshStandardMaterial({ map: roadTexture, roughness: 1, color: 0xb1aa91 }),
      concrete: new THREE.MeshStandardMaterial({ map: concreteTexture, roughness: 0.95, color: 0xc4bda5 }),
      concreteDark: new THREE.MeshStandardMaterial({ map: concreteTexture, roughness: 1, color: 0x827d6b }),
      plaster: new THREE.MeshStandardMaterial({ map: concreteTexture, roughness: 0.93, color: 0xc0b18c }),
      roof: new THREE.MeshStandardMaterial({ color: 0x555b50, roughness: 0.86, metalness: 0.15 }),
      window: new THREE.MeshStandardMaterial({ color: 0x26312e, roughness: 0.35, metalness: 0.35 }),
      door: new THREE.MeshStandardMaterial({ color: 0x4e5142, roughness: 0.9 }),
      metal: new THREE.MeshStandardMaterial({ map: metalTexture, color: 0x858b75, roughness: 0.74, metalness: 0.35 }),
      metalRust: new THREE.MeshStandardMaterial({ map: metalTexture, color: 0x8f684c, roughness: 0.83, metalness: 0.2 }),
      wood: new THREE.MeshStandardMaterial({ color: 0x62503b, roughness: 1 }),
      tree: new THREE.MeshStandardMaterial({ color: 0x514c35, roughness: 1 }),
      leaves: new THREE.MeshStandardMaterial({ color: 0x4f5d3c, roughness: 1, flatShading: true }),
      grass: new THREE.MeshStandardMaterial({ color: 0x74794a, roughness: 1, side: THREE.DoubleSide }),
      rock: new THREE.MeshStandardMaterial({ color: 0x777662, roughness: 1, flatShading: true }),
      accent: new THREE.MeshStandardMaterial({ color: 0xdff05c, emissive: 0x546415, emissiveIntensity: 0.7, roughness: 0.5 })
    };
  }

  heightAt(x, z) {
    return Math.sin(x * 0.025) * 1.15 + Math.cos(z * 0.031) * 0.9 + Math.sin((x + z) * 0.058) * 0.34;
  }

  buildWorld() {
    const groundGeometry = new THREE.PlaneGeometry(320, 320, 100, 100);
    groundGeometry.rotateX(-Math.PI / 2);
    const positions = groundGeometry.attributes.position;
    for (let i = 0; i < positions.count; i++) positions.setY(i, this.heightAt(positions.getX(i), positions.getZ(i)));
    groundGeometry.computeVertexNormals();
    const ground = new THREE.Mesh(groundGeometry, this.materials.ground);
    ground.receiveShadow = true;
    this.world.add(ground);
    this.obstacleMeshes.push(ground);
    this.ground = ground;

    this.createRoad(-13, 0, 12, 300, false);
    this.createRoad(0, 15, 11, 290, true);
    this.createCompounds();
    this.createVegetation();
    this.createMountains();
    this.createPowerLines();
    this.createZone();

    this.weaponRoot = new THREE.Group();
    this.camera.add(this.weaponRoot);
    this.particleGeometry = new THREE.BoxGeometry(0.045, 0.045, 0.045);
  }

  createRoad(x, z, width, length, horizontal) {
    const segments = 90;
    const vertices = [];
    const uvs = [];
    const indices = [];
    for (let i = 0; i <= segments; i++) {
      const along = -length / 2 + length * i / segments;
      for (let side = -1; side <= 1; side += 2) {
        const px = horizontal ? along : x + side * width / 2;
        const pz = horizontal ? z + side * width / 2 : along;
        vertices.push(px, this.heightAt(px, pz) + 0.045, pz);
        uvs.push(side === -1 ? 0 : 1, i / segments);
      }
      if (i < segments) {
        const base = i * 2;
        indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const road = new THREE.Mesh(geometry, this.materials.road);
    road.receiveShadow = true;
    this.world.add(road);
  }

  addBlock(x, z, width, height, depth, material, options = {}) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    const ground = options.absoluteY ? 0 : this.heightAt(x, z);
    mesh.position.set(x, ground + (options.yOffset || 0) + height / 2, z);
    mesh.castShadow = options.castShadow !== false;
    mesh.receiveShadow = true;
    this.world.add(mesh);
    if (options.collider !== false) {
      this.colliders.push({ minX: x - width / 2, maxX: x + width / 2, minZ: z - depth / 2, maxZ: z + depth / 2 });
      this.obstacleMeshes.push(mesh);
    }
    return mesh;
  }

  addDetail(parent, x, y, z, width, height, depth, material) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  createBuilding(x, z, width, depth, height, material = this.materials.concrete) {
    const baseY = this.heightAt(x, z);
    const body = this.addBlock(x, z, width, height, depth, material);
    this.mapBuildings.push({ x, z, width, depth });
    const roof = new THREE.Mesh(new THREE.BoxGeometry(width + 0.45, 0.24, depth + 0.45), this.materials.roof);
    roof.position.set(x, baseY + height + 0.12, z);
    roof.castShadow = roof.receiveShadow = true;
    this.world.add(roof);
    this.obstacleMeshes.push(roof);

    const floors = height > 5.5 ? 2 : 1;
    const windowCount = Math.max(2, Math.floor(width / 3));
    for (let floor = 0; floor < floors; floor++) {
      for (let i = 0; i < windowCount; i++) {
        const wx = x - width / 2 + (i + 0.5) * width / windowCount;
        const wy = baseY + 1.65 + floor * 2.8;
        for (const side of [-1, 1]) {
          const frame = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.35, 0.12), this.materials.concreteDark);
          frame.position.set(wx, wy, z + side * (depth / 2 + 0.045));
          this.world.add(frame);
          const windowMesh = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.08, 0.14), this.materials.window);
          windowMesh.position.set(wx, wy, z + side * (depth / 2 + 0.11));
          this.world.add(windowMesh);
          const divider = new THREE.Mesh(new THREE.BoxGeometry(0.045, 1.08, 0.03), this.materials.metal);
          divider.position.set(wx, wy, z + side * (depth / 2 + 0.2));
          this.world.add(divider);
        }
      }
    }
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.35, 2.35, 0.15), this.materials.door);
    door.position.set(x + width * 0.25, baseY + 1.18, z + depth / 2 + 0.12);
    this.world.add(door);
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.18, 0.45), this.materials.concreteDark);
    lintel.position.set(door.position.x, baseY + 2.48, door.position.z);
    this.world.add(lintel);
    return body;
  }

  createCompounds() {
    const buildings = [
      [-35, 32, 12, 8, 5.8, 'concrete'], [-51, 27, 8, 7, 3.4, 'plaster'], [-31, 48, 9, 7, 3.2, 'concreteDark'],
      [28, -29, 14, 9, 6.2, 'plaster'], [47, -32, 8, 7, 3.3, 'concrete'], [33, -47, 10, 7, 3.4, 'concreteDark'],
      [53, 51, 13, 8, 5.7, 'concrete'], [68, 45, 8, 9, 3.3, 'plaster'],
      [-65, -52, 15, 9, 6.1, 'concreteDark'], [-47, -62, 9, 8, 3.4, 'plaster'],
      [4, -77, 15, 8, 5.8, 'concrete'], [24, -76, 8, 7, 3.3, 'concreteDark'],
      [80, -4, 12, 9, 5.6, 'plaster'], [-84, 68, 12, 8, 5.6, 'concrete'],
      [17, 44, 9, 7, 3.3, 'plaster'], [35, 42, 8, 6, 3.1, 'concreteDark']
    ];
    for (const [x, z, w, d, h, material] of buildings) this.createBuilding(x, z, w, d, h, this.materials[material]);

    const containers = [[-3, 33, 6, 2.5, 2.5, 0], [5, 34, 6, 2.5, 2.5, 0], [59, 24, 6, 2.5, 2.5, 1], [-54, 2, 6, 2.5, 2.5, 1], [17, -48, 6, 2.5, 2.5, 0], [-22, -67, 6, 2.5, 2.5, 0], [70, 69, 6, 2.5, 2.5, 1]];
    for (const [x, z, w, h, d, rotated] of containers) {
      const width = rotated ? d : w;
      const depth = rotated ? w : d;
      const container = this.addBlock(x, z, width, h, depth, this.rng() > 0.5 ? this.materials.metalRust : this.materials.metal);
      for (let i = -2; i <= 2; i++) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(rotated ? 0.06 : 0.09, h * 0.91, rotated ? 0.09 : 0.06), this.materials.roof);
        rib.position.set(x + (rotated ? width / 2 + 0.035 : i * 1.05), container.position.y, z + (rotated ? i * 1.05 : depth / 2 + 0.035));
        this.world.add(rib);
      }
    }

    const walls = [[-19, 25, 12, 1.25, .35], [-23, 56, 9, 1.4, .35], [42, 12, 13, 1.2, .35], [15, -21, .35, 1.25, 10], [-52, -31, 14, 1.5, .35], [61, -48, .35, 1.3, 12], [-70, 34, 10, 1.3, .35], [7, 70, 9, 1.15, .35]];
    for (const [x, z, w, h, d] of walls) this.addBlock(x, z, w, h, d, this.materials.concreteDark);

    const tower = new THREE.Group();
    const tx = -3, tz = -25, ty = this.heightAt(tx, tz);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.addDetail(tower, sx * 1.25, 3.1, sz * 1.25, .18, 6.2, .18, this.materials.metal);
    this.addDetail(tower, 0, 6.15, 0, 3.4, .22, 3.4, this.materials.wood);
    this.addDetail(tower, 0, 7.65, 0, 3.9, .18, 3.9, this.materials.roof);
    for (const sx of [-1, 1]) this.addDetail(tower, sx * 1.55, 6.75, 0, .1, 1.2, 3.1, this.materials.metal);
    tower.position.set(tx, ty, tz);
    this.world.add(tower);
    this.colliders.push({ minX: tx - 1.5, maxX: tx + 1.5, minZ: tz - 1.5, maxZ: tz + 1.5 });

    for (let i = 0; i < 8; i++) {
      const x = -8 + i * 2.1;
      this.addBlock(x, 91, 1.7, 0.75 + this.rng() * 0.35, 1.1, this.materials.concreteDark);
    }
  }

  createVegetation() {
    const count = this.isTouch ? 75 : 115;
    const trunkGeometry = new THREE.CylinderGeometry(0.17, 0.28, 3.4, 6);
    const crownGeometry = new THREE.IcosahedronGeometry(1.65, 1);
    const trunks = new THREE.InstancedMesh(trunkGeometry, this.materials.tree, count);
    const crowns = new THREE.InstancedMesh(crownGeometry, this.materials.leaves, count);
    const dummy = new THREE.Object3D();
    let placed = 0;
    while (placed < count) {
      const x = (this.rng() - 0.5) * 285;
      const z = (this.rng() - 0.5) * 285;
      if (Math.abs(x + 13) < 10 || Math.abs(z - 15) < 9 || Math.hypot(x - 2, z - 78) < 15 || this.collides(x, z, 2.2)) continue;
      const scale = 0.75 + this.rng() * 0.85;
      const y = this.heightAt(x, z);
      dummy.position.set(x, y + 1.7 * scale, z);
      dummy.scale.set(scale, scale, scale);
      dummy.rotation.y = this.rng() * Math.PI;
      dummy.updateMatrix();
      trunks.setMatrixAt(placed, dummy.matrix);
      dummy.position.y = y + 4.15 * scale;
      dummy.scale.set(scale * (0.85 + this.rng() * 0.35), scale * (0.8 + this.rng() * 0.45), scale);
      dummy.updateMatrix();
      crowns.setMatrixAt(placed, dummy.matrix);
      this.colliders.push({ minX: x - 0.22 * scale, maxX: x + 0.22 * scale, minZ: z - 0.22 * scale, maxZ: z + 0.22 * scale });
      placed++;
    }
    trunks.castShadow = trunks.receiveShadow = true;
    crowns.castShadow = crowns.receiveShadow = true;
    this.world.add(trunks, crowns);
    this.obstacleMeshes.push(trunks);

    const rockCount = this.isTouch ? 65 : 105;
    const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), this.materials.rock, rockCount);
    for (let i = 0; i < rockCount; i++) {
      let x = (this.rng() - 0.5) * 290;
      let z = (this.rng() - 0.5) * 290;
      if (Math.hypot(x - 2, z - 78) < 16) { x += 24; z -= 20; }
      const scale = 0.25 + this.rng() * 1.45;
      dummy.position.set(x, this.heightAt(x, z) + scale * 0.35, z);
      dummy.scale.set(scale * (0.8 + this.rng()), scale * (0.45 + this.rng() * 0.45), scale);
      dummy.rotation.set(this.rng(), this.rng() * Math.PI, this.rng() * 0.4);
      dummy.updateMatrix();
      rocks.setMatrixAt(i, dummy.matrix);
      if (scale > 1.1) this.colliders.push({ minX: x - scale * .65, maxX: x + scale * .65, minZ: z - scale * .65, maxZ: z + scale * .65 });
    }
    rocks.castShadow = rocks.receiveShadow = true;
    this.world.add(rocks);
    this.obstacleMeshes.push(rocks);

    const grassCount = this.isTouch ? 500 : 1100;
    const grass = new THREE.InstancedMesh(new THREE.ConeGeometry(0.12, 0.65, 3), this.materials.grass, grassCount);
    for (let i = 0; i < grassCount; i++) {
      const x = (this.rng() - 0.5) * 295;
      const z = (this.rng() - 0.5) * 295;
      const scale = 0.55 + this.rng() * 1.1;
      dummy.position.set(x, this.heightAt(x, z) + 0.24 * scale, z);
      dummy.scale.set(scale, scale, scale);
      dummy.rotation.set(0, this.rng() * Math.PI, (this.rng() - .5) * .2);
      dummy.updateMatrix();
      grass.setMatrixAt(i, dummy.matrix);
    }
    grass.receiveShadow = true;
    this.world.add(grass);
  }

  createMountains() {
    const material = new THREE.MeshStandardMaterial({ color: 0x85836f, roughness: 1, flatShading: true });
    for (let i = 0; i < 34; i++) {
      const angle = i / 34 * Math.PI * 2;
      const radius = 178 + this.rng() * 35;
      const height = 18 + this.rng() * 34;
      const mountain = new THREE.Mesh(new THREE.ConeGeometry(18 + this.rng() * 24, height, 5 + Math.floor(this.rng() * 3)), material);
      mountain.position.set(Math.cos(angle) * radius, height / 2 - 4, Math.sin(angle) * radius);
      mountain.rotation.y = this.rng() * Math.PI;
      mountain.receiveShadow = true;
      this.world.add(mountain);
    }
  }

  createPowerLines() {
    const poles = [];
    for (let z = -125; z <= 125; z += 25) {
      if (Math.abs(z - 15) < 12) continue;
      const x = -23;
      const y = this.heightAt(x, z);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(.1, .16, 7.5, 7), this.materials.wood);
      pole.position.set(x, y + 3.75, z);
      pole.castShadow = true;
      this.world.add(pole);
      const crossbar = new THREE.Mesh(new THREE.BoxGeometry(2.3, .12, .12), this.materials.wood);
      crossbar.position.set(x, y + 7.1, z);
      this.world.add(crossbar);
      poles.push(new THREE.Vector3(x, y + 7.05, z));
    }
    const lineMaterial = new THREE.LineBasicMaterial({ color: 0x34382f, transparent: true, opacity: .75 });
    for (let i = 0; i < poles.length - 1; i++) {
      for (const offset of [-.85, .85]) {
        const a = poles[i], b = poles[i + 1];
        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(a.x + offset, a.y, a.z),
          new THREE.Vector3((a.x + b.x) / 2 + offset, Math.min(a.y, b.y) - 1.5, (a.z + b.z) / 2),
          new THREE.Vector3(b.x + offset, b.y, b.z)
        );
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(12)), lineMaterial);
        this.world.add(line);
      }
    }
  }

  createZone() {
    const zoneMaterial = new THREE.MeshBasicMaterial({ color: 0x7ed8e8, transparent: true, opacity: .085, side: THREE.DoubleSide, depthWrite: false });
    this.zoneWall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 34, 96, 1, true), zoneMaterial);
    this.zoneWall.position.y = 16;
    this.zoneWall.visible = false;
    this.scene.add(this.zoneWall);
    const points = [];
    for (let i = 0; i < 128; i++) points.push(new THREE.Vector3(Math.cos(i / 128 * Math.PI * 2), 0, Math.sin(i / 128 * Math.PI * 2)));
    this.zoneRing = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color: 0xc8f5ff, transparent: true, opacity: .75 }));
    this.zoneRing.visible = false;
    this.scene.add(this.zoneRing);
  }

  buildWeaponModel() {
    while (this.weaponRoot.children.length) this.weaponRoot.remove(this.weaponRoot.children[0]);
    const kind = this.currentSlot === 'secondary' ? 'pistol' : this.primaryType;
    const gun = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: 0x242923, roughness: .48, metalness: .72 });
    const black = new THREE.MeshStandardMaterial({ color: 0x111510, roughness: .67, metalness: .4 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x4e554a, roughness: .4, metalness: .8 });
    const glove = new THREE.MeshStandardMaterial({ color: 0x3f4836, roughness: .95 });
    const sleeve = new THREE.MeshStandardMaterial({ color: 0x77735a, roughness: 1 });
    const box = (x, y, z, w, h, d, material = dark) => this.addDetail(gun, x, y, z, w, h, d, material);
    const barrel = (x, y, z, radius, length) => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 10), metal);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set(x, y, z);
      gun.add(mesh);
      return mesh;
    };

    if (kind === 'pistol') {
      const slide = new THREE.MeshStandardMaterial({ color: 0x474e42, roughness: .42, metalness: .62 });
      const frame = new THREE.MeshStandardMaterial({ color: 0x2c322b, roughness: .55, metalness: .45 });
      box(0, .015, -.14, .095, .075, .4, slide);
      box(0, -.05, -.06, .085, .06, .24, frame);
      box(0, -.075, -.08, .055, .022, .1, frame);
      box(0, -.155, .055, .085, .22, .105, frame).rotation.x = -.2;
      box(0, -.255, .085, .1, .05, .12, black).rotation.x = -.2;
      barrel(0, .015, -.35, .022, .08);
      box(0, .062, -.32, .016, .022, .03, frame);
      box(-.017, .062, -.05, .012, .022, .028, frame);
      box(.017, .062, -.05, .012, .022, .028, frame);
      box(.05, -.13, .085, .085, .125, .17, glove).rotation.z = -.14;
      box(-.05, -.115, .07, .075, .105, .14, glove).rotation.z = .12;
      box(.085, -.265, .2, .15, .21, .2, sleeve).rotation.z = -.24;
      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, .015, -.4);
    } else {
      const long = kind === 'dmr';
      box(0, 0, -.23, .145, .155, long ? .66 : .55, dark);
      box(0, -.015, .16, .13, .14, .25, black);
      box(0, -.015, .34, .16, .18, .2, glove);
      box(0, -.018, long ? -.69 : -.59, .12, .12, long ? .45 : .31, black);
      barrel(0, .008, long ? -.99 : -.83, long ? .026 : .022, long ? .42 : .3);
      barrel(0, .008, long ? -1.22 : -.99, .036, .1);
      const magazine = box(0, -.2, -.19, .105, .31, .16, black);
      magazine.rotation.x = long ? -.05 : -.16;
      box(0, -.15, .04, .1, .26, .13, black).rotation.x = -.2;
      box(0, .115, -.16, .035, .075, .05, black);
      box(0, .12, long ? -.77 : -.64, .035, .09, .045, black);
      box(0, .085, -.23, .055, .035, long ? .64 : .5, metal);
      if (long) {
        barrel(0, .17, -.28, .065, .36);
        box(0, .1, -.28, .04, .09, .06, black);
        box(0, .17, -.28, .135, .018, .38, black);
      }
      box(.1, -.16, -.52, .18, .17, .24, glove).rotation.z = .15;
      box(.16, -.32, -.39, .21, .27, .26, sleeve).rotation.z = .25;
      box(.12, -.19, .08, .17, .18, .2, glove).rotation.z = -.2;
      box(.17, -.36, .19, .22, .28, .25, sleeve).rotation.z = -.25;
      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, .008, long ? -1.3 : -1.07);
    }
    gun.add(this.muzzle);

    const flashCanvas = document.createElement('canvas');
    flashCanvas.width = flashCanvas.height = 64;
    const context = flashCanvas.getContext('2d');
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, '#ffffff');
    gradient.addColorStop(.18, '#fff2a0');
    gradient.addColorStop(.5, 'rgba(255,147,32,.65)');
    gradient.addColorStop(1, 'rgba(255,90,10,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
    this.muzzleFlash = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(flashCanvas), color: 0xffd27a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.muzzleFlash.scale.set(.36, .36, 1);
    this.muzzleFlash.visible = false;
    this.muzzle.add(this.muzzleFlash);
    this.muzzleLight = new THREE.PointLight(0xffa23c, 0, 4);
    this.muzzle.add(this.muzzleLight);

    gun.scale.setScalar(kind === 'pistol' ? .7 : .82);
    gun.rotation.y = -.015;
    this.weaponRoot.add(gun);
    if (!this.weaponFill) {
      this.weaponFill = new THREE.PointLight(0xfff0d8, .55, 1.4, 2);
      this.weaponFill.position.set(.1, .25, -.15);
      this.camera.add(this.weaponFill);
    }
    this.weaponRoot.position.set(.29, -.28, -.44);
    this.weaponRoot.visible = this.state !== 'menu';
    this.weaponKick = 0;
    this.muzzleTimer = 0;
  }

  resetMatch() {
    for (const enemy of this.enemies) this.scene.remove(enemy.group);
    for (const supply of this.supplies) if (supply.mesh.parent) supply.mesh.parent.remove(supply.mesh);
    for (const grenade of this.grenades) this.scene.remove(grenade.mesh);
    for (const effect of this.effects) {
      if (effect.mesh.parent) effect.mesh.parent.remove(effect.mesh);
      if (effect.mesh.geometry && effect.kind !== 'particle') effect.mesh.geometry.dispose();
      if (effect.mesh.material) effect.mesh.material.dispose();
    }
    this.enemies = [];
    this.enemyHitMeshes = [];
    this.supplies = [];
    this.grenades = [];
    this.effects = [];
    this.rng = mulberry32((Date.now() % 1000000) + 1701);
    const spawnX = 2, spawnZ = 78;
    this.player = {
      position: new THREE.Vector3(spawnX, this.heightAt(spawnX, spawnZ) + 1.7, spawnZ),
      yaw: 0, pitch: 0, eyeHeight: 1.7, jumpOffset: 0, verticalVelocity: 0, grounded: true,
      health: 100, armor: 50, medkits: 2, grenades: 2, kills: 0, damage: 0, shots: 0, hits: 0,
      currentSpeed: 0, fireCooldown: 0, reloadTimer: 0, reloadTotal: 0, reloadStage: false,
      healTimer: 0, grenadeCooldown: 0, recoil: 0, stepTimer: 0, matchTime: 0, zoneTick: 0
    };
    this.currentSlot = 'primary';
    this.player.weapons = {
      primary: { ammo: WEAPONS[this.primaryType].mag, reserve: WEAPONS[this.primaryType].reserve },
      secondary: { ammo: WEAPONS.pistol.mag, reserve: WEAPONS.pistol.reserve }
    };
    this.zone = {
      phase: 0, radius: 132, startRadius: 132, targetRadius: 92,
      center: new THREE.Vector2(0, 0), fromCenter: new THREE.Vector2(0, 0), targetCenter: new THREE.Vector2(5, -7),
      waiting: true, timer: 38, shrinkDuration: 26, shrinkElapsed: 0,
      radii: [132, 92, 62, 38, 20, 8], waits: [38, 32, 29, 25, 22], shrinks: [26, 25, 24, 22, 20]
    };
    this.keys = Object.create(null);
    this.mouseDown = this.triggerQueued = this.ads = false;
    this.mobileMove.set(0, 0);
    this.lastAmmo = -1;
    this.buildWeaponModel();
    for (let i = 0; i < 15; i++) this.spawnEnemy(i);
    for (let i = 0; i < SUPPLY_SPOTS.length; i++) {
      const [x, z] = SUPPLY_SPOTS[i];
      const types = ['ammo', 'medkit', 'armor'];
      this.createSupply(x, z, types[i % types.length]);
    }
    this.updateHUD(true);
    this.updateMinimap();
  }

  spawnEnemy(index) {
    let x = 0, z = 0;
    for (let attempt = 0; attempt < 100; attempt++) {
      x = (this.rng() - .5) * 230;
      z = (this.rng() - .5) * 230;
      if (Math.hypot(x - this.player.position.x, z - this.player.position.z) < 32 || this.collides(x, z, 1.2)) continue;
      if (this.enemies.every(enemy => Math.hypot(x - enemy.group.position.x, z - enemy.group.position.z) > 7)) break;
    }
    const group = new THREE.Group();
    const uniformColors = [0x62634c, 0x70654d, 0x4f5b4c, 0x716d59];
    const uniform = new THREE.MeshStandardMaterial({ color: uniformColors[index % uniformColors.length], roughness: .95 });
    const vest = new THREE.MeshStandardMaterial({ color: index % 3 === 0 ? 0x383f35 : 0x494b3b, roughness: .9 });
    const skin = new THREE.MeshStandardMaterial({ color: 0x9a7658, roughness: .9 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x252a24, roughness: .7, metalness: .25 });
    const enemy = {
      id: index, name: BOT_NAMES[index], group, health: 100, alive: true, target: null,
      thinkTimer: this.rng() * .3, fireCooldown: .6 + this.rng(), speed: 2.15 + this.rng() * .65,
      destination: new THREE.Vector3(x, 0, z), strafe: this.rng() > .5 ? 1 : -1,
      walk: this.rng() * 6, moving: false, visibleTarget: false, deathTime: 0, lastShot: 99,
      parts: {}, zoneTick: 0
    };
    const part = (name, xPos, yPos, zPos, width, height, depth, material, hitPart = 'body') => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
      mesh.position.set(xPos, yPos, zPos);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.enemy = enemy;
      mesh.userData.hitPart = hitPart;
      group.add(mesh);
      this.enemyHitMeshes.push(mesh);
      enemy.parts[name] = mesh;
      return mesh;
    };
    part('torso', 0, 1.27, 0, .58, .72, .32, uniform);
    part('vest', 0, 1.3, .02, .64, .53, .38, vest);
    const head = new THREE.Mesh(new THREE.SphereGeometry(.205, 10, 8), skin);
    head.position.set(0, 1.88, 0);
    head.castShadow = true;
    head.userData.enemy = enemy;
    head.userData.hitPart = 'head';
    group.add(head);
    this.enemyHitMeshes.push(head);
    enemy.parts.head = head;
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(.24, 10, 6, 0, Math.PI * 2, 0, Math.PI * .55), dark);
    helmet.position.set(0, 1.94, 0);
    helmet.castShadow = true;
    helmet.userData.enemy = enemy;
    helmet.userData.hitPart = 'head';
    group.add(helmet);
    this.enemyHitMeshes.push(helmet);
    part('leftLeg', -.16, .5, 0, .2, .78, .23, uniform, 'limb');
    part('rightLeg', .16, .5, 0, .2, .78, .23, uniform, 'limb');
    part('leftArm', -.39, 1.27, .07, .17, .7, .19, uniform, 'limb').rotation.x = -.4;
    part('rightArm', .39, 1.27, .07, .17, .7, .19, uniform, 'limb').rotation.x = -.55;
    const gun = new THREE.Mesh(new THREE.BoxGeometry(.1, .11, .88), dark);
    gun.position.set(.19, 1.32, .43);
    group.add(gun);
    const pack = new THREE.Mesh(new THREE.BoxGeometry(.45, .55, .2), vest);
    pack.position.set(0, 1.3, -.25);
    group.add(pack);
    group.position.set(x, this.heightAt(x, z), z);
    this.scene.add(group);
    this.enemies.push(enemy);
  }

  currentWeapon() {
    return this.currentSlot === 'secondary' ? WEAPONS.pistol : WEAPONS[this.primaryType];
  }

  currentAmmo() {
    return this.player.weapons[this.currentSlot];
  }

  startMatch() {
    this.audio.init();
    this.resetMatch();
    this.state = 'playing';
    $('menu').classList.add('hidden');
    $('pause-screen').classList.add('hidden');
    $('result-screen').classList.add('hidden');
    $('hud').classList.remove('hidden');
    document.body.classList.remove('menu-open');
    this.weaponRoot.visible = true;
    this.zoneWall.visible = this.zoneRing.visible = true;
    if (this.isTouch) {
      $('mobile-controls').classList.remove('hidden');
    } else {
      $('mobile-controls').classList.add('hidden');
      this.requestLock();
    }
    this.announce('行动开始', '16 名战斗人员已进入灰脊高地 · 活到最后');
    this.toast('WASD 移动 · 右键机瞄 · E 拾取物资');
    this.clock.getDelta();
  }

  requestLock() {
    const result = this.canvas.requestPointerLock();
    if (result && result.catch) result.catch(() => this.pauseGame());
  }

  pauseGame() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.mouseDown = this.triggerQueued = this.ads = false;
    this.keys = Object.create(null);
    $('scope-lens').classList.remove('show');
    $('ads-vignette').classList.remove('show');
    $('pause-screen').classList.remove('hidden');
    $('mobile-controls').classList.add('hidden');
  }

  resumeGame() {
    if (this.state !== 'paused') return;
    this.audio.init();
    if (this.isTouch) {
      this.state = 'playing';
      $('pause-screen').classList.add('hidden');
      $('mobile-controls').classList.remove('hidden');
    } else this.requestLock();
  }

  returnToMenu() {
    this.state = 'menu';
    if (document.pointerLockElement) document.exitPointerLock();
    $('menu').classList.remove('hidden');
    $('pause-screen').classList.add('hidden');
    $('result-screen').classList.add('hidden');
    $('hud').classList.add('hidden');
    $('mobile-controls').classList.add('hidden');
    document.body.classList.add('menu-open');
    this.weaponRoot.visible = false;
    this.zoneWall.visible = this.zoneRing.visible = false;
    this.mouseDown = this.triggerQueued = this.ads = false;
    $('scope-lens').classList.remove('show');
    $('ads-vignette').classList.remove('show');
  }

  finishMatch(victory = false) {
    if (this.state === 'ended') return;
    const rank = victory ? 1 : this.enemies.filter(enemy => enemy.alive).length + 1;
    this.state = 'ended';
    this.mouseDown = this.triggerQueued = this.ads = false;
    $('scope-lens').classList.remove('show');
    $('ads-vignette').classList.remove('show');
    if (document.pointerLockElement) document.exitPointerLock();
    $('mobile-controls').classList.add('hidden');
    $('pause-screen').classList.add('hidden');
    $('result-screen').classList.remove('hidden');
    $('result-rank').textContent = `#${rank}`;
    $('result-title').textContent = victory ? '大吉大利，成功撤离' : '行动结束，虽败犹荣';
    $('result-subtitle').textContent = victory ? '你是灰脊高地最后的幸存者。' : `本次行动排名第 ${rank} 位，调整装备后再度出击。`;
    $('result-eyebrow').innerHTML = `<span>${String(rank).padStart(2, '0')}</span> ${victory ? 'OPERATION COMPLETE' : 'OPERATION CLOSED'}`;
    $('result-kills').textContent = this.player.kills;
    $('result-damage').textContent = Math.round(this.player.damage);
    $('result-accuracy').textContent = `${this.player.shots ? Math.round(this.player.hits / this.player.shots * 100) : 0}%`;
    $('result-time').textContent = formatTime(this.player.matchTime);
    if (this.player.kills > this.bestKills) {
      this.bestKills = this.player.kills;
      this.saveNumber('ashfall-best-kills', this.bestKills);
    }
    $('best-record').textContent = `个人最佳：${this.bestKills} 次淘汰 · 本地战绩已保存`;
    if (victory) this.audio.kill();
  }

  bindEvents() {
    addEventListener('resize', () => {
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(innerWidth, innerHeight);
      this.renderer.setPixelRatio(this.softwareRenderer ? 0.6 : Math.min(devicePixelRatio, this.isTouch ? 1.25 : 1.6));
    });
    addEventListener('contextmenu', event => {
      event.preventDefault();
      if (this.state === 'playing' && performance.now() - this.lastAdsToggle > 250) this.ads = !this.ads;
    });
    addEventListener('blur', () => { this.mouseDown = this.triggerQueued = false; this.keys = Object.create(null); });

    document.querySelectorAll('[data-weapon]').forEach(button => button.addEventListener('click', () => {
      this.primaryType = button.dataset.weapon;
      document.querySelectorAll('[data-weapon]').forEach(option => {
        const selected = option === button;
        option.classList.toggle('selected', selected);
        option.setAttribute('aria-checked', String(selected));
      });
      if (this.state === 'menu') this.buildWeaponModel();
    }));
    document.querySelectorAll('[data-difficulty]').forEach(button => button.addEventListener('click', () => {
      this.difficulty = button.dataset.difficulty;
      document.querySelectorAll('[data-difficulty]').forEach(option => option.classList.toggle('selected', option === button));
    }));

    const sensitivityChanged = (value, source) => {
      this.sensitivity = Number(value) * 0.000036;
      $('sensitivity').value = value;
      $('pause-sensitivity').value = value;
      $('sensitivity-value').textContent = value;
      $('pause-sensitivity-value').textContent = value;
      if (source) this.saveNumber('ashfall-sensitivity', value);
    };
    const savedSensitivity = this.loadNumber('ashfall-sensitivity') || 50;
    sensitivityChanged(savedSensitivity);
    $('sensitivity').addEventListener('input', event => sensitivityChanged(event.target.value, true));
    $('pause-sensitivity').addEventListener('input', event => sensitivityChanged(event.target.value, true));
    $('volume').addEventListener('input', event => {
      const value = Number(event.target.value);
      $('volume-value').textContent = value;
      this.audio.setVolume(value / 100);
    });
    $('audio-toggle').addEventListener('click', () => { this.audio.init(); this.audio.toggle(); this.updateMenuAudioButton(); });
    $('deploy-button').addEventListener('click', () => this.startMatch());
    $('resume-button').addEventListener('click', () => this.resumeGame());
    $('quit-button').addEventListener('click', () => this.returnToMenu());
    $('restart-button').addEventListener('click', () => this.startMatch());
    $('lobby-button').addEventListener('click', () => this.returnToMenu());
    $('heal-button').addEventListener('click', () => this.useMedkit());
    $('grenade-button').addEventListener('click', () => this.throwGrenade());

    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement === this.canvas) {
        if (this.state === 'paused') {
          this.state = 'playing';
          $('pause-screen').classList.add('hidden');
          this.clock.getDelta();
        }
      } else if (this.state === 'playing' && !this.isTouch) this.pauseGame();
    });
    document.addEventListener('mousemove', event => {
      if (document.pointerLockElement !== this.canvas || this.state !== 'playing') return;
      const zoomScale = this.ads ? this.currentWeapon().adsFov / 74 : 1;
      this.player.yaw -= event.movementX * this.sensitivity * zoomScale;
      this.player.pitch = clamp(this.player.pitch - event.movementY * this.sensitivity * zoomScale, -1.46, 1.46);
    });
    document.addEventListener('mousedown', event => {
      if (this.state !== 'playing') return;
      if (event.button === 0) { this.mouseDown = true; this.triggerQueued = true; }
      if (event.button === 2) { this.ads = !this.ads; this.lastAdsToggle = performance.now(); }
    });
    document.addEventListener('mouseup', event => {
      if (event.button === 0) this.mouseDown = false;
    });
    this.canvas.addEventListener('click', () => {
      if (this.state === 'playing' && !this.isTouch && document.pointerLockElement !== this.canvas) this.requestLock();
    });

    document.addEventListener('keydown', event => {
      if (event.code === 'Escape' && this.isTouch && this.state === 'playing') { this.pauseGame(); return; }
      if (this.state !== 'playing') return;
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ControlLeft', 'ControlRight', 'ShiftLeft'].includes(event.code)) event.preventDefault();
      this.keys[event.code] = true;
      if (event.repeat) return;
      if (event.code === 'KeyR') this.startReload();
      if (event.code === 'Digit1') this.switchWeapon('primary');
      if (event.code === 'Digit2') this.switchWeapon('secondary');
      if (event.code === 'KeyF') this.useMedkit();
      if (event.code === 'KeyG') this.throwGrenade();
      if (event.code === 'KeyE') this.pickupSupply();
      if (event.code === 'Space') this.jump();
      if (event.code === 'KeyQ') this.ads = !this.ads;
    });
    document.addEventListener('keyup', event => {
      this.keys[event.code] = false;
    });
    this.bindTouchControls();
  }

  bindTouchControls() {
    const stick = $('move-stick');
    const nub = $('move-nub');
    let stickPointer = null;
    const updateStick = event => {
      const rect = stick.getBoundingClientRect();
      const x = event.clientX - rect.left - rect.width / 2;
      const y = event.clientY - rect.top - rect.height / 2;
      const length = Math.hypot(x, y) || 1;
      const max = 35;
      const scale = Math.min(1, max / length);
      const nx = x * scale, ny = y * scale;
      nub.style.transform = `translate(${nx}px, ${ny}px)`;
      this.mobileMove.set(nx / max, -ny / max);
    };
    stick.addEventListener('pointerdown', event => { stickPointer = event.pointerId; stick.setPointerCapture(event.pointerId); updateStick(event); });
    stick.addEventListener('pointermove', event => { if (event.pointerId === stickPointer) updateStick(event); });
    const releaseStick = event => {
      if (event.pointerId !== stickPointer) return;
      stickPointer = null;
      this.mobileMove.set(0, 0);
      nub.style.transform = '';
    };
    stick.addEventListener('pointerup', releaseStick);
    stick.addEventListener('pointercancel', releaseStick);

    const lookZone = $('look-zone');
    let lookPointer = null, lastX = 0, lastY = 0;
    lookZone.addEventListener('pointerdown', event => { lookPointer = event.pointerId; lastX = event.clientX; lastY = event.clientY; lookZone.setPointerCapture(event.pointerId); });
    lookZone.addEventListener('pointermove', event => {
      if (event.pointerId !== lookPointer || this.state !== 'playing') return;
      const zoomScale = this.ads ? this.currentWeapon().adsFov / 74 : 1;
      this.player.yaw -= (event.clientX - lastX) * this.sensitivity * 1.45 * zoomScale;
      this.player.pitch = clamp(this.player.pitch - (event.clientY - lastY) * this.sensitivity * 1.45 * zoomScale, -1.46, 1.46);
      lastX = event.clientX; lastY = event.clientY;
    });
    const releaseLook = event => { if (event.pointerId === lookPointer) lookPointer = null; };
    lookZone.addEventListener('pointerup', releaseLook);
    lookZone.addEventListener('pointercancel', releaseLook);

    const fire = $('mobile-fire');
    fire.addEventListener('pointerdown', event => { event.preventDefault(); fire.setPointerCapture(event.pointerId); this.mouseDown = this.triggerQueued = true; });
    const stopFire = () => { this.mouseDown = false; };
    fire.addEventListener('pointerup', stopFire);
    fire.addEventListener('pointercancel', stopFire);
    $('mobile-aim').addEventListener('pointerdown', event => { event.preventDefault(); this.ads = !this.ads; event.currentTarget.classList.toggle('active', this.ads); });
    $('mobile-jump').addEventListener('pointerdown', () => this.jump());
    $('mobile-reload').addEventListener('pointerdown', () => this.startReload());
    $('mobile-interact').addEventListener('pointerdown', () => this.pickupSupply());
    $('mobile-pause').addEventListener('pointerdown', () => this.pauseGame());
  }

  updateMenuAudioButton() {
    $('audio-toggle').classList.toggle('muted', this.audio.muted);
    $('audio-toggle').title = this.audio.muted ? '开启声音' : '关闭声音';
  }

  collides(x, z, radius = .42) {
    if (Math.abs(x) > 147 || Math.abs(z) > 147) return true;
    for (const box of this.colliders) {
      if (x + radius > box.minX && x - radius < box.maxX && z + radius > box.minZ && z - radius < box.maxZ) return true;
    }
    return false;
  }

  moveActor(position, dx, dz, radius = .42) {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) / .28));
    const stepX = dx / steps, stepZ = dz / steps;
    for (let i = 0; i < steps; i++) {
      if (!this.collides(position.x + stepX, position.z, radius)) position.x += stepX;
      if (!this.collides(position.x, position.z + stepZ, radius)) position.z += stepZ;
    }
  }

  jump() {
    if (this.state === 'playing' && this.player.grounded && this.player.healTimer <= 0) {
      this.player.verticalVelocity = 5.4;
      this.player.grounded = false;
    }
  }

  switchWeapon(slot) {
    if (this.currentSlot === slot || !this.player) return;
    this.currentSlot = slot;
    this.player.reloadTimer = 0;
    this.player.fireCooldown = .25;
    this.mouseDown = this.triggerQueued = false;
    this.ads = false;
    this.buildWeaponModel();
    this.audio.reload(1);
    this.updateHUD(true);
  }

  startReload() {
    if (this.state !== 'playing' || this.player.reloadTimer > 0 || this.player.healTimer > 0) return;
    const weapon = this.currentWeapon();
    const ammo = this.currentAmmo();
    if (ammo.ammo >= weapon.mag || ammo.reserve <= 0) return;
    this.player.reloadTimer = weapon.reload;
    this.player.reloadTotal = weapon.reload;
    this.player.reloadStage = false;
    this.mouseDown = this.triggerQueued = false;
    this.audio.reload(0);
    const indicator = $('reload-indicator');
    indicator.style.setProperty('--reload-time', `${weapon.reload}s`);
    indicator.classList.remove('hidden');
    const bar = indicator.querySelector('i');
    bar.style.animation = 'none';
    void bar.offsetWidth;
    bar.style.animation = '';
  }

  finishReload() {
    const weapon = this.currentWeapon();
    const ammo = this.currentAmmo();
    const needed = weapon.mag - ammo.ammo;
    const loaded = Math.min(needed, ammo.reserve);
    ammo.ammo += loaded;
    ammo.reserve -= loaded;
    this.audio.reload(1);
    $('reload-indicator').classList.add('hidden');
    this.updateHUD(true);
  }

  useMedkit() {
    if (this.state !== 'playing' || this.player.medkits <= 0 || this.player.health >= 100 || this.player.healTimer > 0) return;
    this.player.medkits--;
    this.player.healTimer = 2.4;
    this.player.reloadTimer = 0;
    $('reload-indicator').classList.add('hidden');
    this.mouseDown = this.triggerQueued = false;
    this.toast('正在使用急救包 · 保持警戒');
    this.audio.heal();
    this.updateHUD(true);
  }

  throwGrenade() {
    if (this.state !== 'playing' || this.player.grenades <= 0 || this.player.grenadeCooldown > 0) return;
    this.player.grenades--;
    this.player.grenadeCooldown = .75;
    const direction = new THREE.Vector3();
    this.camera.getWorldDirection(direction);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(.09, 8, 6), new THREE.MeshStandardMaterial({ color: 0x343c29, roughness: .65, metalness: .5 }));
    mesh.position.copy(this.camera.position).addScaledVector(direction, .55);
    mesh.castShadow = true;
    this.scene.add(mesh);
    this.grenades.push({ mesh, velocity: direction.multiplyScalar(14).add(new THREE.Vector3(0, 4.6, 0)), timer: 2.35, bounces: 0 });
    this.audio.reload(0);
    this.toast('破片手雷已投掷');
    this.updateHUD(true);
  }

  createSupply(x, z, type) {
    const group = new THREE.Group();
    const boxMaterial = new THREE.MeshStandardMaterial({ color: type === 'medkit' ? 0x747960 : 0x625940, roughness: .9 });
    const crate = new THREE.Mesh(new THREE.BoxGeometry(.72, .45, .52), boxMaterial);
    crate.position.y = .24;
    crate.castShadow = crate.receiveShadow = true;
    group.add(crate);
    const strapA = new THREE.Mesh(new THREE.BoxGeometry(.09, .47, .54), this.materials.roof);
    strapA.position.set(-.21, .25, 0);
    group.add(strapA);
    const strapB = strapA.clone();
    strapB.position.x = .21;
    group.add(strapB);
    const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(.105, 0), this.materials.accent);
    beacon.position.y = .86;
    group.add(beacon);
    const ring = new THREE.Mesh(new THREE.RingGeometry(.52, .55, 24), new THREE.MeshBasicMaterial({ color: 0xe8ff65, transparent: true, opacity: .45, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = .035;
    group.add(ring);
    group.position.set(x, this.heightAt(x, z) + .03, z);
    this.scene.add(group);
    const supply = { mesh: group, type, active: true, beacon, ring, phase: this.rng() * Math.PI * 2 };
    this.supplies.push(supply);
    return supply;
  }

  pickupSupply() {
    if (this.state !== 'playing' || !this.nearbySupply) return;
    const supply = this.nearbySupply;
    if (!supply.active) return;
    supply.active = false;
    this.scene.remove(supply.mesh);
    if (supply.type === 'ammo') {
      this.player.weapons.primary.reserve += WEAPONS[this.primaryType].mag * 2;
      this.player.weapons.secondary.reserve += 12;
      this.toast(`已拾取 ${WEAPONS[this.primaryType].caliber} 弹药`);
    } else if (supply.type === 'medkit') {
      this.player.medkits = Math.min(5, this.player.medkits + 1);
      this.toast('已拾取急救包 × 1');
    } else {
      this.player.armor = Math.min(100, this.player.armor + 50);
      this.toast('已更换军用防弹衣 · 护甲 +50');
    }
    this.audio.pickup();
    this.nearbySupply = null;
    $('interaction').classList.add('hidden');
    this.updateHUD(true);
  }

  updatePlayer(dt) {
    const player = this.player;
    player.matchTime += dt;
    player.fireCooldown = Math.max(0, player.fireCooldown - dt);
    player.grenadeCooldown = Math.max(0, player.grenadeCooldown - dt);
    const crouched = this.keys.ControlLeft || this.keys.ControlRight;
    const forwardInput = (this.keys.KeyW ? 1 : 0) - (this.keys.KeyS ? 1 : 0) + this.mobileMove.y;
    const rightInput = (this.keys.KeyD ? 1 : 0) - (this.keys.KeyA ? 1 : 0) + this.mobileMove.x;
    const inputLength = Math.hypot(forwardInput, rightInput);
    const sprinting = (this.keys.ShiftLeft || this.keys.ShiftRight || this.mobileMove.y > .92) && forwardInput > 0 && !this.ads && !crouched && player.healTimer <= 0;
    const speed = crouched ? 2.45 : sprinting ? 7.4 : this.ads ? 3.1 : player.healTimer > 0 ? 2.2 : 4.65;
    let moveX = 0, moveZ = 0;
    if (inputLength > .05) {
      const forward = forwardInput / Math.max(1, inputLength);
      const right = rightInput / Math.max(1, inputLength);
      const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
      moveX = (-sin * forward + cos * right) * speed;
      moveZ = (-cos * forward - sin * right) * speed;
      this.moveActor(player.position, moveX * dt, moveZ * dt);
      player.currentSpeed = lerp(player.currentSpeed, speed, Math.min(1, dt * 10));
      player.stepTimer -= dt;
      if (player.grounded && player.stepTimer <= 0) {
        this.audio.footstep(sprinting);
        player.stepTimer = sprinting ? .3 : crouched ? .62 : .43;
      }
    } else player.currentSpeed = lerp(player.currentSpeed, 0, Math.min(1, dt * 10));
    this.sprinting = sprinting;
    this.crouched = crouched;

    if (!player.grounded) {
      player.verticalVelocity -= 13.5 * dt;
      player.jumpOffset += player.verticalVelocity * dt;
      if (player.jumpOffset <= 0) {
        player.jumpOffset = 0;
        player.verticalVelocity = 0;
        player.grounded = true;
        this.audio.footstep(true);
      }
    }
    player.eyeHeight = lerp(player.eyeHeight, crouched ? 1.13 : 1.7, Math.min(1, dt * 11));
    player.position.y = this.heightAt(player.position.x, player.position.z) + player.eyeHeight + player.jumpOffset;

    if (player.healTimer > 0) {
      player.healTimer -= dt;
      if (player.healTimer <= 0) {
        player.health = Math.min(100, player.health + 75);
        this.toast('治疗完成 · 生命值已恢复');
        this.audio.pickup();
        this.updateHUD(true);
      }
    }
    if (player.reloadTimer > 0) {
      player.reloadTimer -= dt;
      if (!player.reloadStage && player.reloadTimer < player.reloadTotal * .46) {
        player.reloadStage = true;
        this.audio.reload(1);
      }
      if (player.reloadTimer <= 0) this.finishReload();
    }

    player.recoil = lerp(player.recoil, 0, Math.min(1, dt * 12));
    this.camera.position.copy(player.position);
    this.camera.rotation.set(player.pitch + player.recoil, player.yaw, 0);
    const targetFov = sprinting && !this.ads ? 79 : 74;
    this.camera.fov = lerp(this.camera.fov, targetFov, Math.min(1, dt * 12));
    this.camera.updateProjectionMatrix();

    const moving = player.currentSpeed > .4;
    document.documentElement.style.setProperty('--spread', `${this.ads ? 4 : 8 + player.currentSpeed * .8 + (this.mouseDown ? 7 : 0)}px`);
    const scopeAim = this.ads;
    $('crosshair').classList.toggle('ads', this.ads);
    $('ads-vignette').classList.toggle('show', this.ads && !scopeAim);
    $('scope-lens').classList.toggle('show', scopeAim);
    if (scopeAim) $('scope-zoom').textContent = `${(Math.tan(THREE.MathUtils.degToRad(37)) / Math.tan(THREE.MathUtils.degToRad(this.currentWeapon().adsFov / 2))).toFixed(1)}×`;
    $('lock-hint').classList.toggle('hidden', this.isTouch || document.pointerLockElement === this.canvas);
    $('stance-label').textContent = player.healTimer > 0 ? `治疗中 ${Math.max(0, player.healTimer).toFixed(1)}s` : crouched ? '蹲伏隐蔽' : sprinting ? '快速机动' : moving ? '战术移动' : '战斗状态';
  }

  updateWeapon(dt) {
    const player = this.player;
    const weapon = this.currentWeapon();
    this.muzzleTimer = Math.max(0, this.muzzleTimer - dt);
    this.muzzleFlash.visible = this.muzzleTimer > 0;
    this.muzzleLight.intensity = this.muzzleTimer > 0 ? 2.5 : 0;
    if (this.muzzleFlash.visible) {
      this.muzzleFlash.material.rotation = this.rng() * Math.PI;
      const scale = .28 + this.rng() * .2;
      this.muzzleFlash.scale.set(scale, scale, 1);
    }
    if (player.fireCooldown <= 0 && player.reloadTimer <= 0 && player.healTimer <= 0) {
      if ((weapon.auto && this.mouseDown) || this.triggerQueued) {
        this.fireWeapon();
        this.triggerQueued = false;
      }
    } else if (!weapon.auto) this.triggerQueued = false;

    this.bobTime = (this.bobTime || 0) + dt * (3 + player.currentSpeed * 1.4);
    const movement = clamp(player.currentSpeed / 5, 0, 1);
    const bobX = Math.sin(this.bobTime) * .012 * movement;
    const bobY = Math.abs(Math.cos(this.bobTime)) * .009 * movement;
    const pistolAds = this.currentSlot === 'secondary';
    const pistolAim = pistolAds && this.ads;
    const viewScale = 1;
    const targetX = this.ads ? (pistolAds ? .23 : 0) : pistolAds ? .23 : this.sprinting ? .34 : .29;
    const targetY = this.ads ? (pistolAds ? -.21 : this.primaryType === 'dmr' ? -.12 : -.104) : pistolAds ? -.21 : this.sprinting ? -.36 : -.28;
    const targetZ = this.ads ? (pistolAds ? -.42 : -.34) : pistolAds ? -.42 : -.44;
    const smoothing = Math.min(1, dt * 13);
    this.weaponRoot.scale.setScalar(lerp(this.weaponRoot.scale.x, viewScale, smoothing));
    this.weaponRoot.visible = !this.ads;
    this.weaponRoot.position.x = lerp(this.weaponRoot.position.x, targetX + bobX, smoothing);
    this.weaponRoot.position.y = lerp(this.weaponRoot.position.y, targetY - bobY - this.weaponKick * .7, smoothing);
    this.weaponRoot.position.z = lerp(this.weaponRoot.position.z, targetZ + this.weaponKick, smoothing);
    this.weaponRoot.rotation.x = lerp(this.weaponRoot.rotation.x, this.sprinting ? .45 : pistolAim ? .01 : 0, smoothing);
    this.weaponRoot.rotation.y = lerp(this.weaponRoot.rotation.y, this.sprinting ? -.28 : pistolAim ? -.03 : 0, smoothing);
    this.weaponRoot.rotation.z = lerp(this.weaponRoot.rotation.z, this.sprinting ? -.22 : -bobX * 1.2, smoothing);
    if (player.reloadTimer > 0) {
      const progress = 1 - player.reloadTimer / player.reloadTotal;
      this.weaponRoot.rotation.z += Math.sin(progress * Math.PI) * .55;
      this.weaponRoot.rotation.x += Math.sin(progress * Math.PI * 2) * .18;
      this.weaponRoot.position.y -= Math.sin(progress * Math.PI) * .14;
    }
    this.weaponKick = lerp(this.weaponKick, 0, Math.min(1, dt * 16));
  }

  fireWeapon() {
    const player = this.player;
    const weapon = this.currentWeapon();
    const ammo = this.currentAmmo();
    if (ammo.ammo <= 0) {
      this.audio.empty();
      player.fireCooldown = .25;
      this.mouseDown = false;
      this.startReload();
      return;
    }
    ammo.ammo--;
    player.shots++;
    player.fireCooldown = weapon.interval;
    player.recoil += weapon.recoil * (this.ads ? .72 : 1);
    this.weaponKick = Math.min(.12, this.weaponKick + (weapon === WEAPONS.dmr ? .085 : .045));
    this.muzzleTimer = .045;
    this.audio.shot(this.currentSlot === 'secondary' ? 'pistol' : this.primaryType);

    const direction = new THREE.Vector3();
    this.camera.getWorldDirection(direction);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const movementSpread = player.currentSpeed * .00065 + (player.grounded ? 0 : .015);
    const spread = (this.ads ? weapon.adsSpread : weapon.spread) + movementSpread;
    direction.addScaledVector(right, (this.rng() - .5) * spread * 2);
    direction.addScaledVector(up, (this.rng() - .5) * spread * 2);
    direction.normalize();
    this.raycaster.set(this.camera.position, direction);
    this.raycaster.far = weapon.range;
    const targets = this.obstacleMeshes.concat(this.enemyHitMeshes.filter(mesh => mesh.userData.enemy.alive));
    const hits = this.raycaster.intersectObjects(targets, false);
    let end = this.camera.position.clone().addScaledVector(direction, weapon.range);
    if (hits.length) {
      const hit = hits[0];
      end = hit.point;
      const enemy = hit.object.userData.enemy;
      if (enemy && enemy.alive) {
        const headshot = hit.object.userData.hitPart === 'head';
        const limb = hit.object.userData.hitPart === 'limb';
        const damage = weapon.damage * (headshot ? 1.85 : limb ? .82 : 1);
        player.hits++;
        player.damage += Math.min(enemy.health, damage);
        this.damageEnemy(enemy, damage, this.player, headshot);
        this.showHit(headshot, Math.round(damage));
        this.addImpact(hit.point, headshot ? 0xffc46b : 0xc6b69a, 4);
      } else this.addImpact(hit.point, 0xd5c7a3, 4);
    }
    const muzzlePosition = new THREE.Vector3();
    this.muzzle.getWorldPosition(muzzlePosition);
    this.addTracer(muzzlePosition, end, 0xffd58a, .055);
    this.updateHUD(true);
  }

  showHit(headshot, damage) {
    const marker = $('hitmarker');
    marker.classList.remove('show', 'headshot');
    void marker.offsetWidth;
    marker.classList.add('show');
    if (headshot) marker.classList.add('headshot');
    const label = $('hit-label');
    label.textContent = headshot ? `爆头 ${damage}` : damage;
    label.style.color = headshot ? '#ffca63' : '#fff';
    label.classList.remove('show');
    void label.offsetWidth;
    label.classList.add('show');
    this.audio.hit(headshot);
  }

  targetPosition(target) {
    if (target === this.player) return target.position;
    return new THREE.Vector3(target.group.position.x, target.group.position.y + 1.25, target.group.position.z);
  }

  targetAlive(target) {
    return target === this.player ? this.state === 'playing' && this.player.health > 0 : target && target.alive;
  }

  canSee(origin, target) {
    const dx = target.x - origin.x;
    const dz = target.z - origin.z;
    for (const box of this.colliders) {
      let near = 0, far = 1;
      for (const [start, delta, min, max] of [[origin.x, dx, box.minX, box.maxX], [origin.z, dz, box.minZ, box.maxZ]]) {
        if (Math.abs(delta) < 0.00001) {
          if (start < min || start > max) { near = 2; break; }
        } else {
          const a = (min - start) / delta;
          const b = (max - start) / delta;
          near = Math.max(near, Math.min(a, b));
          far = Math.min(far, Math.max(a, b));
          if (near > far) break;
        }
      }
      if (near <= far && far > 0.025 && near < 0.975) return false;
    }
    return true;
  }

  findTarget(enemy) {
    const origin = new THREE.Vector3(enemy.group.position.x, enemy.group.position.y + 1.6, enemy.group.position.z);
    const candidates = [this.player, ...this.enemies.filter(other => other !== enemy && other.alive)];
    candidates.sort((a, b) => {
      const pa = this.targetPosition(a), pb = this.targetPosition(b);
      return pa.distanceToSquared(origin) - pb.distanceToSquared(origin);
    });
    const sight = this.difficulty === 'veteran' ? 82 : 69;
    for (let i = 0; i < Math.min(5, candidates.length); i++) {
      const targetPosition = this.targetPosition(candidates[i]);
      if (targetPosition.distanceTo(origin) < sight && this.canSee(origin, targetPosition)) return candidates[i];
    }
    return null;
  }

  updateEnemies(dt) {
    for (const enemy of this.enemies) {
      enemy.lastShot += dt;
      if (!enemy.alive) {
        enemy.deathTime += dt;
        enemy.group.rotation.x = lerp(enemy.group.rotation.x, -Math.PI / 2, Math.min(1, dt * 5));
        enemy.group.position.y = lerp(enemy.group.position.y, this.heightAt(enemy.group.position.x, enemy.group.position.z) + .15, Math.min(1, dt * 5));
        if (enemy.deathTime > 7 && enemy.group.parent) this.scene.remove(enemy.group);
        continue;
      }
      const position = enemy.group.position;
      const zoneDistance = Math.hypot(position.x - this.zone.center.x, position.z - this.zone.center.y);
      if (zoneDistance > this.zone.radius) {
        enemy.health -= (1.2 + this.zone.phase * 1.25) * dt;
        enemy.destination.set(this.zone.center.x + (this.rng() - .5) * 8, 0, this.zone.center.y + (this.rng() - .5) * 8);
        enemy.target = null;
        if (enemy.health <= 0) { this.killEnemy(enemy, null, '安全区'); continue; }
      }

      enemy.thinkTimer -= dt;
      if (enemy.thinkTimer <= 0) {
        enemy.thinkTimer = .18 + this.rng() * .16;
        enemy.target = this.findTarget(enemy);
        enemy.visibleTarget = !!enemy.target;
        if (!enemy.target && (position.distanceToSquared(enemy.destination) < 8 || this.rng() < .12)) {
          const angle = this.rng() * Math.PI * 2;
          const radius = this.rng() * Math.max(8, this.zone.radius * .65);
          enemy.destination.set(this.zone.center.x + Math.cos(angle) * radius, 0, this.zone.center.y + Math.sin(angle) * radius);
        }
        if (this.rng() < .08) enemy.strafe *= -1;
      }

      let moveX = 0, moveZ = 0;
      let faceX = enemy.destination.x - position.x;
      let faceZ = enemy.destination.z - position.z;
      let targetDistance = Infinity;
      if (this.targetAlive(enemy.target)) {
        const targetPosition = this.targetPosition(enemy.target);
        faceX = targetPosition.x - position.x;
        faceZ = targetPosition.z - position.z;
        targetDistance = Math.hypot(faceX, faceZ);
        const inv = 1 / Math.max(.01, targetDistance);
        const nx = faceX * inv, nz = faceZ * inv;
        if (targetDistance > 25) { moveX = nx; moveZ = nz; }
        else if (targetDistance < 9) { moveX = -nx * .65; moveZ = -nz * .65; }
        else { moveX = -nz * enemy.strafe * .72; moveZ = nx * enemy.strafe * .72; }
        enemy.fireCooldown -= dt;
        if (enemy.fireCooldown <= 0 && targetDistance < (this.difficulty === 'veteran' ? 82 : 69)) {
          this.enemyFire(enemy, enemy.target, targetDistance);
          enemy.fireCooldown = (this.difficulty === 'veteran' ? .24 : .38) + this.rng() * .48;
        }
      } else {
        const distance = Math.hypot(faceX, faceZ);
        if (distance > 1.5) { moveX = faceX / distance; moveZ = faceZ / distance; }
      }
      enemy.moving = Math.abs(moveX) + Math.abs(moveZ) > .05;
      if (enemy.moving) {
        const moveSpeed = enemy.speed * (zoneDistance > this.zone.radius ? 1.35 : enemy.target ? 1 : .72);
        const oldX = position.x, oldZ = position.z;
        this.moveActor(position, moveX * moveSpeed * dt, moveZ * moveSpeed * dt, .38);
        if (Math.hypot(position.x - oldX, position.z - oldZ) < .001) {
          const sideX = -moveZ * enemy.strafe, sideZ = moveX * enemy.strafe;
          this.moveActor(position, sideX * moveSpeed * dt, sideZ * moveSpeed * dt, .38);
          enemy.strafe *= this.rng() < .02 ? -1 : 1;
        }
        enemy.walk += dt * moveSpeed * 4.5;
      }
      position.y = this.heightAt(position.x, position.z);
      if (Math.abs(faceX) + Math.abs(faceZ) > .1) enemy.group.rotation.y = Math.atan2(faceX, faceZ);
      const swing = enemy.moving ? Math.sin(enemy.walk) * .55 : 0;
      enemy.parts.leftLeg.rotation.x = swing;
      enemy.parts.rightLeg.rotation.x = -swing;
      if (!enemy.target) {
        enemy.parts.leftArm.rotation.x = -swing * .65;
        enemy.parts.rightArm.rotation.x = swing * .65;
      }
    }
  }

  enemyFire(enemy, target, distance) {
    const origin = new THREE.Vector3(enemy.group.position.x, enemy.group.position.y + 1.42, enemy.group.position.z);
    const targetPosition = this.targetPosition(target).clone();
    if (!this.canSee(origin, targetPosition)) {
      enemy.visibleTarget = false;
      enemy.fireCooldown = .18;
      return;
    }
    enemy.lastShot = 0;
    const playerTarget = target === this.player;
    let accuracy = (this.difficulty === 'veteran' ? .79 : .64) - distance * (this.difficulty === 'veteran' ? .0055 : .0065);
    if (playerTarget && this.player.currentSpeed > 5) accuracy -= .1;
    if (playerTarget && this.crouched) accuracy -= .035;
    if (!playerTarget) accuracy += .06;
    const hit = this.rng() < clamp(accuracy, .12, .78);
    if (!hit) {
      targetPosition.x += (this.rng() - .5) * (1.2 + distance * .055);
      targetPosition.y += (this.rng() - .5) * 1.1;
      targetPosition.z += (this.rng() - .5) * (1.2 + distance * .055);
    }
    const damage = (this.difficulty === 'veteran' ? 12 : 9) + this.rng() * 5;
    if (hit) {
      if (playerTarget) this.damagePlayer(damage, enemy);
      else {
        target.health -= damage;
        if (target.health <= 0) this.killEnemy(target, enemy);
      }
    }
    this.addTracer(origin, targetPosition, 0xffad62, .09);
    const playerDistance = this.player.position.distanceTo(origin);
    if (playerDistance < 125) this.audio.shot('ar', playerDistance);
  }

  damageEnemy(enemy, amount, attacker, headshot = false) {
    if (!enemy.alive) return;
    enemy.health -= amount;
    if (attacker === this.player) enemy.target = this.player;
    if (enemy.health <= 0) this.killEnemy(enemy, attacker, headshot ? '爆头' : null);
  }

  killEnemy(enemy, killer, special = null) {
    if (!enemy.alive) return;
    enemy.alive = false;
    enemy.health = 0;
    enemy.deathTime = 0;
    enemy.target = null;
    enemy.parts.leftLeg.rotation.x = enemy.parts.rightLeg.rotation.x = 0;
    const killerName = killer === this.player ? '你' : killer ? killer.name : '安全区';
    this.addKillFeed(killerName, enemy.name, special || (killer ? WEAPONS[this.primaryType].name : 'ZONE'));
    if (killer === this.player) {
      this.player.kills++;
      this.audio.kill();
      this.toast(`淘汰 ${enemy.name} · ${this.enemies.filter(bot => bot.alive).length + 1} 人存活`);
      if (this.rng() < .8) {
        const types = ['ammo', 'ammo', 'medkit', 'armor'];
        this.createSupply(enemy.group.position.x + .7, enemy.group.position.z, types[Math.floor(this.rng() * types.length)]);
      }
    }
    this.updateHUD(true);
    if (this.enemies.every(bot => !bot.alive) && this.player.health > 0) this.finishMatch(true);
  }

  damagePlayer(amount, attacker = null, environmental = false) {
    if (this.state !== 'playing') return;
    const player = this.player;
    if (!environmental) {
      const absorbed = Math.min(player.armor, amount * .58);
      player.armor -= absorbed;
      player.health -= amount - absorbed;
      if (player.healTimer > 0) {
        player.healTimer = 0;
        this.toast('治疗被敌方火力打断');
      }
      const vignette = $('damage-vignette');
      vignette.classList.remove('show');
      void vignette.offsetWidth;
      vignette.classList.add('show');
      this.audio.hurt();
      if (attacker) {
        const dx = attacker.group.position.x - player.position.x;
        const dz = attacker.group.position.z - player.position.z;
        const worldAngle = Math.atan2(dx, -dz);
        const relative = worldAngle + player.yaw;
        const indicator = $('damage-direction');
        indicator.style.transform = `translateX(-50%) rotate(${relative}rad)`;
        indicator.classList.remove('show');
        void indicator.offsetWidth;
        indicator.classList.add('show');
      }
    } else player.health -= amount;
    player.health = Math.max(0, player.health);
    this.updateHUD(true);
    if (player.health <= 0) this.finishMatch(false);
  }

  updateZone(dt) {
    const zone = this.zone;
    if (zone.phase < zone.radii.length - 1) {
      zone.timer -= dt;
      if (zone.waiting && zone.timer <= 0) {
        zone.waiting = false;
        zone.timer = zone.shrinks[zone.phase];
        zone.shrinkDuration = zone.timer;
        zone.shrinkElapsed = 0;
        this.announce('安全区正在收缩', '立即向标记区域转移 · 区外将持续受到伤害');
        this.audio.zone();
      } else if (!zone.waiting) {
        zone.shrinkElapsed += dt;
        const progress = clamp(zone.shrinkElapsed / zone.shrinkDuration, 0, 1);
        zone.radius = lerp(zone.startRadius, zone.targetRadius, progress);
        zone.center.lerpVectors(zone.fromCenter, zone.targetCenter, progress);
        if (zone.timer <= 0) {
          zone.radius = zone.targetRadius;
          zone.center.copy(zone.targetCenter);
          zone.phase++;
          if (zone.phase < zone.radii.length - 1) {
            zone.waiting = true;
            zone.timer = zone.waits[zone.phase];
            zone.startRadius = zone.radius;
            zone.targetRadius = zone.radii[zone.phase + 1];
            zone.fromCenter.copy(zone.center);
            const angle = this.rng() * Math.PI * 2;
            const shift = Math.min(13, (zone.radius - zone.targetRadius) * .35);
            zone.targetCenter.set(zone.center.x + Math.cos(angle) * shift, zone.center.y + Math.sin(angle) * shift);
            this.announce(`第 ${zone.phase + 1} 阶段已解锁`, '新的安全区已标记在小地图上');
          }
        }
      }
    }
    this.zoneWall.position.x = this.zoneRing.position.x = zone.center.x;
    this.zoneWall.position.z = this.zoneRing.position.z = zone.center.y;
    this.zoneWall.scale.set(zone.radius, 1, zone.radius);
    this.zoneRing.scale.set(zone.radius, 1, zone.radius);
    this.zoneRing.position.y = this.heightAt(zone.center.x, zone.center.y) + .12;
    this.zoneWall.material.opacity = .07 + Math.sin(this.player.matchTime * 2) * .018;
    const outside = Math.hypot(this.player.position.x - zone.center.x, this.player.position.z - zone.center.y) > zone.radius;
    $('zone-warning').classList.toggle('hidden', !outside);
    if (outside) {
      this.damagePlayer((1.1 + zone.phase * 1.35) * dt, null, true);
      this.player.zoneTick -= dt;
      if (this.player.zoneTick <= 0) {
        this.player.zoneTick = 1.2;
        const vignette = $('damage-vignette');
        vignette.classList.remove('show');
        void vignette.offsetWidth;
        vignette.classList.add('show');
      }
    } else this.player.zoneTick = 0;
  }

  updateSupplies(dt) {
    let nearest = null;
    let nearestDistance = 2.75;
    for (const supply of this.supplies) {
      if (!supply.active) continue;
      supply.phase += dt * 2;
      supply.beacon.rotation.y += dt * 1.8;
      supply.beacon.position.y = .84 + Math.sin(supply.phase) * .08;
      supply.ring.material.opacity = .28 + Math.sin(supply.phase) * .15;
      const distance = Math.hypot(supply.mesh.position.x - this.player.position.x, supply.mesh.position.z - this.player.position.z);
      if (distance < nearestDistance) { nearest = supply; nearestDistance = distance; }
    }
    this.nearbySupply = nearest;
    $('interaction').classList.toggle('hidden', !nearest);
    if (nearest) {
      const names = { ammo: '拾取武器弹药', medkit: '拾取急救包', armor: '拾取军用防弹衣' };
      $('interaction').querySelector('span').textContent = names[nearest.type];
    }
  }

  updateGrenades(dt) {
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const grenade = this.grenades[i];
      grenade.timer -= dt;
      grenade.velocity.y -= 12 * dt;
      grenade.mesh.position.addScaledVector(grenade.velocity, dt);
      grenade.mesh.rotation.x += dt * 8;
      grenade.mesh.rotation.z += dt * 5;
      const ground = this.heightAt(grenade.mesh.position.x, grenade.mesh.position.z) + .09;
      if (grenade.mesh.position.y < ground) {
        grenade.mesh.position.y = ground;
        if (Math.abs(grenade.velocity.y) > 1.4) this.audio.grenadeBounce();
        grenade.velocity.y = Math.abs(grenade.velocity.y) * .43;
        grenade.velocity.x *= .72;
        grenade.velocity.z *= .72;
      }
      if (grenade.timer <= 0) {
        this.explode(grenade.mesh.position);
        this.scene.remove(grenade.mesh);
        grenade.mesh.geometry.dispose();
        grenade.mesh.material.dispose();
        this.grenades.splice(i, 1);
      }
    }
  }

  explode(position) {
    this.audio.explosion(this.player.position.distanceTo(position));
    this.addExplosion(position);
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const distance = enemy.group.position.distanceTo(position);
      if (distance < 13) {
        const damage = 125 * (1 - distance / 15);
        this.player.damage += Math.min(enemy.health, damage);
        this.damageEnemy(enemy, damage, this.player);
      }
    }
    const playerDistance = this.player.position.distanceTo(position);
    if (playerDistance < 10) this.damagePlayer(105 * (1 - playerDistance / 12));
  }

  addTracer(start, end, color, life = .07) {
    const geometry = new THREE.BufferGeometry().setFromPoints([start.clone(), end.clone()]);
    const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity: .85, blending: THREE.AdditiveBlending, depthWrite: false });
    const line = new THREE.Line(geometry, material);
    this.scene.add(line);
    this.effects.push({ mesh: line, life, maxLife: life, kind: 'line' });
  }

  addImpact(position, color, count) {
    for (let i = 0; i < count; i++) {
      const material = new THREE.MeshBasicMaterial({ color, transparent: true });
      const particle = new THREE.Mesh(this.particleGeometry, material);
      particle.position.copy(position);
      this.scene.add(particle);
      const velocity = new THREE.Vector3((this.rng() - .5) * 2.8, this.rng() * 2.2, (this.rng() - .5) * 2.8);
      this.effects.push({ mesh: particle, velocity, life: .35 + this.rng() * .25, maxLife: .6, kind: 'particle' });
    }
  }

  addExplosion(position) {
    for (let i = 0; i < 34; i++) {
      const color = i < 15 ? 0xffa43d : 0x5a5140;
      const material = new THREE.MeshBasicMaterial({ color, transparent: true });
      const particle = new THREE.Mesh(this.particleGeometry, material);
      particle.scale.setScalar(i < 15 ? 3 : 6);
      particle.position.copy(position);
      this.scene.add(particle);
      const direction = new THREE.Vector3(this.rng() - .5, this.rng() * .9, this.rng() - .5).normalize();
      const velocity = direction.multiplyScalar(4 + this.rng() * 12);
      this.effects.push({ mesh: particle, velocity, life: .65 + this.rng() * .75, maxLife: 1.4, kind: 'particle' });
    }
    const light = new THREE.PointLight(0xff8a32, 16, 28);
    light.position.copy(position).add(new THREE.Vector3(0, 1, 0));
    this.scene.add(light);
    this.effects.push({ mesh: light, life: .28, maxLife: .28, kind: 'light' });
  }

  updateEffects(dt) {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const effect = this.effects[i];
      effect.life -= dt;
      if (effect.kind === 'particle') {
        effect.velocity.y -= 8 * dt;
        effect.mesh.position.addScaledVector(effect.velocity, dt);
        effect.mesh.material.opacity = clamp(effect.life / effect.maxLife, 0, 1);
      } else if (effect.kind === 'line') effect.mesh.material.opacity = clamp(effect.life / effect.maxLife, 0, 1);
      else if (effect.kind === 'light') effect.mesh.intensity = 16 * clamp(effect.life / effect.maxLife, 0, 1);
      if (effect.life <= 0) {
        this.scene.remove(effect.mesh);
        if (effect.kind === 'line') effect.mesh.geometry.dispose();
        if (effect.mesh.material) effect.mesh.material.dispose();
        this.effects.splice(i, 1);
      }
    }
  }

  addKillFeed(killer, victim, weapon) {
    const item = document.createElement('div');
    item.className = 'kill-item';
    const killerSpan = document.createElement('b');
    killerSpan.textContent = killer;
    const weaponSpan = document.createElement('em');
    weaponSpan.textContent = `〔 ${weapon} 〕`;
    item.append(killerSpan, weaponSpan, document.createTextNode(victim));
    $('kill-feed').prepend(item);
    while ($('kill-feed').children.length > 5) $('kill-feed').lastElementChild.remove();
    setTimeout(() => item.remove(), 5200);
  }

  toast(message) {
    const item = document.createElement('div');
    item.className = 'toast';
    item.textContent = message;
    $('toast-stack').append(item);
    setTimeout(() => item.remove(), 2450);
  }

  announce(title, subtitle) {
    const element = $('announcement');
    element.querySelector('strong').textContent = title;
    element.querySelector('span').textContent = subtitle;
    element.classList.remove('hidden');
    element.style.animation = 'none';
    void element.offsetWidth;
    element.style.animation = '';
    clearTimeout(this.announcementTimeout);
    this.announcementTimeout = setTimeout(() => element.classList.add('hidden'), 3550);
  }

  updateHUD(force = false) {
    if (!this.player) return;
    const player = this.player;
    const ammo = this.currentAmmo();
    const weapon = this.currentWeapon();
    $('alive-count').textContent = this.enemies.filter(enemy => enemy.alive).length + (player.health > 0 ? 1 : 0);
    $('kill-count').textContent = player.kills;
    $('health-number').textContent = Math.ceil(player.health);
    $('health-bar').style.width = `${player.health}%`;
    $('health-bar').style.background = player.health < 30 ? '#ff6956' : '#e6ebdc';
    $('armor-number').textContent = Math.ceil(player.armor);
    $('armor-bar').style.width = `${player.armor}%`;
    $('medkit-count').textContent = player.medkits;
    $('grenade-count').textContent = player.grenades;
    $('weapon-name').textContent = weapon.name;
    $('caliber-label').textContent = weapon.caliber;
    $('fire-mode').textContent = weapon.mode;
    $('ammo-count').textContent = String(ammo.ammo).padStart(2, '0');
    $('reserve-count').textContent = ammo.reserve;
    $('slot-primary').classList.toggle('active', this.currentSlot === 'primary');
    $('slot-secondary').classList.toggle('active', this.currentSlot === 'secondary');
    if (force || ammo.ammo !== this.lastAmmo) {
      const track = $('ammo-track');
      track.replaceChildren();
      const visibleRounds = Math.min(weapon.mag, 30);
      for (let i = 0; i < visibleRounds; i++) {
        const round = document.createElement('i');
        if (i >= Math.ceil(ammo.ammo / weapon.mag * visibleRounds)) round.className = 'empty';
        track.append(round);
      }
      this.lastAmmo = ammo.ammo;
    }
    if (this.zone) {
      $('zone-timer').textContent = this.zone.phase >= this.zone.radii.length - 1 ? 'FINAL' : formatTime(this.zone.timer);
      $('zone-label').textContent = this.zone.phase >= this.zone.radii.length - 1 ? '最终安全区' : this.zone.waiting ? '安全区收缩倒计时' : '安全区正在收缩';
      $('zone-phase').textContent = `PHASE ${String(this.zone.phase + 1).padStart(2, '0')}`;
      $('objective').querySelector('b').textContent = this.zone.waiting ? '搜集物资，留意下一次缩圈' : '立即转移，进入下一安全区';
    }
  }

  updateMinimap() {
    const canvas = $('minimap');
    const context = canvas.getContext('2d');
    const width = canvas.width, height = canvas.height;
    const centerX = width / 2, centerY = height / 2;
    const scale = 1.25;
    const player = this.player;
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#3d4935';
    context.fillRect(0, 0, width, height);
    context.strokeStyle = 'rgba(208,222,188,.075)';
    context.lineWidth = 1;
    for (let i = 0; i <= width; i += 22) {
      context.beginPath(); context.moveTo(i, 0); context.lineTo(i, height); context.stroke();
      context.beginPath(); context.moveTo(0, i); context.lineTo(width, i); context.stroke();
    }
    const mapPoint = (x, z) => [centerX + (x - player.position.x) * scale, centerY + (z - player.position.z) * scale];
    context.strokeStyle = 'rgba(174,172,139,.45)';
    context.lineWidth = 7;
    let a = mapPoint(-13, -150), b = mapPoint(-13, 150);
    context.beginPath(); context.moveTo(...a); context.lineTo(...b); context.stroke();
    a = mapPoint(-150, 15); b = mapPoint(150, 15);
    context.beginPath(); context.moveTo(...a); context.lineTo(...b); context.stroke();
    context.fillStyle = 'rgba(26,31,24,.75)';
    context.strokeStyle = 'rgba(193,201,174,.35)';
    context.lineWidth = 1;
    for (const building of this.mapBuildings) {
      const [x, y] = mapPoint(building.x, building.z);
      context.fillRect(x - building.width * scale / 2, y - building.depth * scale / 2, building.width * scale, building.depth * scale);
      context.strokeRect(x - building.width * scale / 2, y - building.depth * scale / 2, building.width * scale, building.depth * scale);
    }
    for (const supply of this.supplies) {
      if (!supply.active) continue;
      const [x, y] = mapPoint(supply.mesh.position.x, supply.mesh.position.z);
      if (x < 0 || x > width || y < 0 || y > height) continue;
      context.fillStyle = 'rgba(232,255,101,.65)';
      context.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    const drawZone = (center, radius, color, lineWidth, dash = []) => {
      const [x, y] = mapPoint(center.x, center.y);
      context.strokeStyle = color;
      context.lineWidth = lineWidth;
      context.setLineDash(dash);
      context.beginPath();
      context.arc(x, y, radius * scale, 0, Math.PI * 2);
      context.stroke();
      context.setLineDash([]);
    };
    drawZone(this.zone.center, this.zone.radius, 'rgba(227,245,244,.9)', 2);
    if (this.zone.waiting && this.zone.phase < this.zone.radii.length - 1) drawZone(this.zone.targetCenter, this.zone.targetRadius, '#e8ff65', 1.5, [5, 4]);
    for (const enemy of this.enemies) {
      if (!enemy.alive || enemy.lastShot > 2.2) continue;
      const [x, y] = mapPoint(enemy.group.position.x, enemy.group.position.z);
      context.fillStyle = `rgba(255,111,82,${clamp(1 - enemy.lastShot / 2.2, 0, 1)})`;
      context.beginPath(); context.arc(x, y, 3, 0, Math.PI * 2); context.fill();
    }
    context.save();
    context.translate(centerX, centerY);
    context.rotate(-player.yaw);
    context.fillStyle = '#e8ff65';
    context.shadowColor = '#17200e';
    context.shadowBlur = 4;
    context.beginPath();
    context.moveTo(0, -8); context.lineTo(5.5, 6); context.lineTo(0, 3.5); context.lineTo(-5.5, 6); context.closePath(); context.fill();
    context.restore();
    context.strokeStyle = 'rgba(228,239,211,.25)';
    context.strokeRect(.5, .5, width - 1, height - 1);

    const x = player.position.x, z = player.position.z;
    let location = '灰脊高地';
    if (x < -20 && z > 15) location = '西侧居民区';
    else if (x > 12 && z < -12) location = '废弃工业区';
    else if (x > 38 && z > 30) location = '东部前哨站';
    else if (x < -35 && z < -25) location = '旧矿场';
    else if (Math.abs(x) < 25 && z < -52) location = '南部仓库';
    else if (Math.abs(x) < 25 && z > 50) location = '降落点 / A';
    $('location-name').textContent = location;
    $('grid-coordinate').textContent = `N ${Math.round(150 - z)} / E ${Math.round(x + 150)}`;
  }

  updateMenu(dt) {
    this.menuTime += dt * .055;
    const radius = 118;
    this.camera.position.set(Math.cos(this.menuTime + .45) * radius, 43 + Math.sin(this.menuTime * 2) * 4, Math.sin(this.menuTime + .45) * radius);
    this.camera.lookAt(-5, 3, 0);
    this.camera.fov = lerp(this.camera.fov, 55, Math.min(1, dt * 3));
    this.camera.updateProjectionMatrix();
    this.weaponRoot.visible = false;
  }

  animate() {
    requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), .25);
    if (this.state === 'menu') this.updateMenu(dt);
    else if (this.state === 'playing') {
      this.updatePlayer(dt);
      this.updateWeapon(dt);
      this.updateZone(dt);
      if (this.state === 'playing') {
        this.updateEnemies(dt);
        this.updateSupplies(dt);
        this.updateGrenades(dt);
        this.updateEffects(dt);
      }
      this.hudTimer -= dt;
      this.mapTimer -= dt;
      if (this.hudTimer <= 0) { this.updateHUD(); this.hudTimer = .1; }
      if (this.mapTimer <= 0) { this.updateMinimap(); this.mapTimer = .12; }
    }
    if (this.state === 'menu' || this.state === 'playing') {
      this.renderer.render(this.scene, this.camera);
      if (this.state === 'playing' && this.ads && this.currentSlot === 'secondary') this.renderScopeLens();
    }
  }
}

new AshfallGame();
