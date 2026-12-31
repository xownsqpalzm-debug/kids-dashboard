# 자녀 대시보드

자녀가 할 일을 적고 체크한 뒤 얼굴 확인을 하면 부모 계정에 알림이 뜨고, 부모가 얼굴 확인 후 승인한다.

- 작업 폴더: 미니PC `~/Documents/TJ/kids-dashboard`
- GitHub: `xownsqpalzm-debug/kids-dashboard` (공개, Pages)
- 사용 주소: https://xownsqpalzm-debug.github.io/kids-dashboard/
- 태블릿 한 대를 같이 쓰는 방식. 계정·얼굴 숫자·할 일은 그 기기 브라우저(localStorage)에만 있고 서버·외부 API 없음. 저장소에 사진·얼굴 데이터를 올리지 말 것.
- 얼굴 인식: `@vladmandic/face-api` 1.7.15(MIT, 개발 종료)를 `vendor/`·`models/`에 넣음(2026-12-31 아빠 허락). `index.html`의 CSP 가 외부 전송을 막으니 지우지 말 것.
- 파일: `app.js` 화면·데이터, `face.js` 카메라·인식·다이나믹 아일랜드(일치 기준 `MATCH`, 가까움 `NEAR`), `style.css`.
- 한계: 사진으로 속을 수 있고, 브라우저를 잘 다루면 인증을 건너뛸 수 있음.
- 부모 계정이 있으면 계정 추가에 부모 비밀번호가 필요.
- 시험: 헤드리스 크롬 + 가짜 카메라로 흐름 확인(2026-12-31). 실제 태블릿·실제 얼굴은 미확인.
