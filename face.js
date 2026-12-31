// 카메라 + 얼굴 인식 + 다이나믹 아일랜드. 영상은 저장하지 않고, 숫자 128개만 app.js 가 저장한다.
'use strict';

const Face = (() => {
  const MATCH = 0.5;    // 두 얼굴 숫자의 거리. 작을수록 엄격
  const NEAR = 0.22;    // 얼굴 폭 / 화면 폭. 이보다 크면 "다가왔다"
  const video = document.getElementById('video');
  const island = document.getElementById('island');
  const text = document.getElementById('islandText');
  let stream = null, starting = null, loading = null, pillTimer = 0;

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const options = () => new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 });

  function load() {
    loading ||= Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri('models'),
      faceapi.nets.faceLandmark68Net.loadFromUri('models'),
      faceapi.nets.faceRecognitionNet.loadFromUri('models'),
    ]).catch(e => { loading = null; throw e; });
    return loading;
  }

  // 카메라를 켠다. 못 켜면 예외
  function start() {
    if (stream) return Promise.resolve();
    starting ||= (async () => {
      await load();
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: 640, height: 480 }, audio: false });
      video.srcObject = s;
      await video.play();
      stream = s;
    })().finally(() => { starting = null; });
    return starting;
  }

  function stop() {
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
    video.srcObject = null;
  }

  const ready = () => stream && video.readyState >= 2 && video.videoWidth > 0;

  async function present() {
    if (!ready()) return false;
    return !!(await faceapi.detectSingleFace(video, options()));
  }

  // 화면에서 가장 큰 얼굴 하나: { near, count, descriptor }
  async function read() {
    if (!ready()) return null;
    const all = await faceapi.detectAllFaces(video, options()).withFaceLandmarks().withFaceDescriptors();
    if (!all.length) return null;
    const best = all.sort((a, b) => b.detection.box.width - a.detection.box.width)[0];
    return { near: best.detection.box.width / video.videoWidth >= NEAR, count: all.length, descriptor: Array.from(best.descriptor) };
  }

  const distance = (faces, d) => Math.min(...faces.map(f => faceapi.euclideanDistance(f, d)));

  // 본인 얼굴이면서, 등록된 사람 중 가장 가까워야 통과
  function isOwner(account, everyone, descriptor) {
    if (!account.faces.length) return false;
    const mine = distance(account.faces, descriptor);
    return mine < MATCH && everyone.every(a => a.id === account.id || !a.faces.length || distance(a.faces, descriptor) > mine);
  }

  function show(state, message) {
    clearTimeout(pillTimer);
    island.className = state;
    text.textContent = message || '';
    document.body.classList.toggle('scanning', state.startsWith('open'));
  }
  const open = message => show('open', message);
  const hide = () => show('', '');
  function toast(message) {
    show('pill', message);
    pillTimer = setTimeout(hide, 3000);
  }
  async function success(message) {
    show('open success', message);
    await sleep(1200);
    hide();
  }

  return { start, stop, present, read, isOwner, open, hide, toast, success, sleep };
})();
