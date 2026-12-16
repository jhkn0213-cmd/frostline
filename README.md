# Frostline 설원 기지

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/jhkn0213-cmd/frostline)

링크만 열면 바로 친구와 함께 하는 브라우저 3D 팀 데스매치 FPS예요. 레드 대 블루로 싸우고, 빈자리는 AI 봇이 채워요.

- **모드:** 팀 데스매치. 40킬을 먼저 하거나 8분이 지났을 때 앞선 팀이 이겨요. 경기가 끝나면 다음 맵을 투표로 정하고, 채널은 3개예요.
- **맵:** 설원 기지(눈 덮인 산악 기지), 사막 마을(골목·시장·지붕 위 다리), 야간 항구(비 오는 밤의 컨테이너 미로와 크레인).
- **무기:** 주무기 6종(VX-4 돌격소총, K-9 기관단총, M-12 산탄총, HMG-60 경기관총, DMR-7 지정사수소총, LR-90 저격총)과 보조무기 3종(P-17 권총, R-44 리볼버, VP-9 기관권총) 중에서 골라요. 로비, 사망 화면, 일시정지 메뉴, B키로 바꿀 수 있어요.
- **조작:** WASD 이동, 마우스 조준, 좌클릭 사격, 우클릭 정조준, R 재장전, 1·2·Q 주무기/보조무기, B 무기 선택, Space 점프, Shift 달리기, C 앉기, Tab 점수판, Enter 채팅. 휴대폰은 가로로 두고 터치로 조작해요.

## 구조

```
server.js          게임 페이지를 보내 주고, 플레이어 상태를 모두에게 중계하는 서버 (Node.js + ws)
public/index.html  게임 전체 (3D, 조작, 화면, 봇)
public/three.min.js  3D 엔진 (three.js r159)
public/og.jpg      링크 공유 미리보기 이미지
render.yaml        Render 무료 배포 설정
Dockerfile         다른 호스팅용 (Railway, Koyeb 등)
```

서버는 판정을 하지 않는 중계기예요. 위치·사격·피격 같은 정보는 각 브라우저가 보내고, 서버는 바뀐 부분만 모아 초당 20번 모두에게 뿌려 줘요. 맵의 봇과 경기 시간·점수는 가장 먼저 들어온 플레이어(방장)의 브라우저가 계산하고, 방장이 나가면 다음 사람이 이어받아요.

## 내 컴퓨터에서 실행

Node.js 18 이상이 필요해요.

```bash
npm install
npm start
```

브라우저에서 http://localhost:3000 을 열면 돼요. 같은 와이파이의 친구는 `http://내컴퓨터IP:3000` 으로 들어올 수 있어요.

## 무료로 인터넷에 올리기 (Render)

1. 이 폴더를 GitHub 저장소에 올려요.
2. https://render.com 에 GitHub 계정으로 로그인해요. 신용카드는 필요 없어요.
3. **New → Blueprint** 를 누르고 저장소를 고르면 `render.yaml` 설정대로 바로 배포돼요.
   (또는 **New → Web Service** 에서 Build `npm install`, Start `npm start`, 플랜 Free 를 고르세요.)
4. 몇 분 뒤 `https://frostline-xxxx.onrender.com` 같은 주소가 생겨요. 이 링크를 친구에게 보내면 끝이에요.

무료 플랜은 15분 동안 아무도 접속하지 않으면 잠들어요. 그 뒤 첫 접속은 깨어나는 데 1분쯤 걸리고, 게임 중에는 잠들지 않아요.
