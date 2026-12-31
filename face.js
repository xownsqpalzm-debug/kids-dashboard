// 카메라 + 얼굴 인식 + 다이나믹 아일랜드. 영상은 저장하지 않고, 숫자 128개만 app.js 가 저장한다.
'use strict';

const Face = (() => {
  const MATCH = 0.5;    // 두 얼굴 숫자의 거리. 작을수록 엄격
  const NEAR = 0.22;    // 얼굴 폭 / 화면 폭. 이보다 크면 "다가왔다"
  const video = document.getElementById('video');
  const island = document.getElementById('island');
  const text = document.getElementById('islandText');
  let stream = null, starting = null, loading = null, bannerTimer = 0, askTimer = 0, askDone = null;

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

  const $ = id => document.getElementById(id);
  // 평소 모양: 로그인 중이면 이름이 보이는 작은 알약, 아니면 빈 알약
  let base = 'idle';
  function show(state) {
    clearTimeout(bannerTimer);
    if (island.className !== state) {
      island.className = state;
      // 모양이 바뀔 때 살짝 튕긴다
      island.animate([{ scale: '.94 1.06' }, { scale: '1.03 .97' }, { scale: '1' }], { duration: 460, easing: 'ease-out' });
    }
    document.body.classList.toggle('scanning', state.startsWith('open') || state === 'ask');
  }
  function live(name) {
    base = name ? 'live' : 'idle';
    $('liveName').textContent = name || '';
  }
  function open(message) {
    text.textContent = message;
    show('open');
  }
  function hide() {
    if (askDone) askDone(true);
    text.textContent = '';
    show(base);
  }
  function toast(title, sub = '', icon = '✓') {
    $('bannerTitle').textContent = title;
    $('bannerSub').textContent = sub;
    $('bannerIcon').textContent = icon;
    show('banner');
    bannerTimer = setTimeout(() => show(base), 3200);
  }
  async function success(message) {
    text.textContent = message;
    show('open success');
    await sleep(1400);
    hide();
  }
  // 로그아웃을 묻는다. 5초 안에 취소를 누르면 true
  function askLogout() {
    return new Promise(resolve => {
      const end = Date.now() + 5000;
      askDone = stay => { askDone = null; clearInterval(askTimer); show(base); resolve(stay); };
      $('askCount').textContent = 5;
      show('ask');
      askTimer = setInterval(() => {
        const left = Math.ceil((end - Date.now()) / 1000);
        if (left <= 0) askDone(false);
        else $('askCount').textContent = left;
      }, 200);
      $('askCancel').onclick = () => askDone && askDone(true);
    });
  }

  return { start, stop, present, read, isOwner, open, hide, live, toast, success, askLogout, sleep };
})();
