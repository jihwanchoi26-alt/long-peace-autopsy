# body.glb — 출처와 라이선스

`body.glb` 는 아래 저작물을 가공한 2차 저작물이며 **CC BY-SA 4.0** 으로 배포한다.
(https://creativecommons.org/licenses/by-sa/4.0/)

## 필수 표기 (원문 그대로)

- "BodyParts3D - The Database Center for Life Science - CC-BY-SA 2.1 Japan"
- "Z-Anatomy - The open source atlas of anatomy - CC-BY-SA 4.0"
- "Cranial Nerves and Foramina - by University of Dundee, CAHID - CC-BY 4.0"

원 배포본의 고지문은 같은 폴더의 `License.txt` 에 그대로 실었다.

## 가공 내용

- 표피(`SKIN_TORSO`, `SKIN_LIMBS`)와 심장(`HEART`)은 이전 판 `body.glb`(같은 Z-Anatomy 계열)를 그대로 썼다.
- 골격(`BONE_*`)과 신경계(`NERVE_*`)는 Z-Anatomy 의 skeletal / nervous 메시로 교체했다.
  부위별로 묶어 합치고(팔·다리 좌우, 골반, 척추, 흉곽, 두개골 / 뇌·뇌신경, 척수, 팔·다리 신경),
  눈에 보이는 크기에 비례해 삼각형 수를 줄였다(골격 약 11만, 신경 약 9만).
- 학교 전시용으로 외부 생식기를 표피에서 들어내고, 그 자리와 그 조각이 가리던 골반 앞 홈을 매끄러운 살로 메웠다(마네킹처럼).
  그리로 가는 신경 가지(Genital branch of genitofemoral nerve)도 뺐다.
- 재질·텍스처는 넣지 않았다(색은 게임 코드가 정한다).
- 재현 스크립트: 저장소의 `scripts/blender/build_body.py`.

## 넣지 않은 것과 그 이유

| 제외한 구성 요소 | 이유 |
| --- | --- |
| 내이(달팽이관·전정) — University of Dundee | CC BY-NC-SA 4.0, 비상업 조건 |
| 신장 — lissiecowley | CC BY-NC 4.0, 비상업 조건 (애초에 이 모델에 쓰지 않음) |
| 대뇌 겉질·백질·기저핵 — "Brainder" / "White matter" (Univ. of Washington) | 라이선스 명시 없음 |
| 안구, 경막, 뇌실·신경핵·신경로 등 속 구조 | 밖에서 보이지 않거나 게임 범위 밖 |
| 외부 생식기(표피)와 그리로 가는 신경 가지 | 학교 전시용 |

따라서 이 파일에는 비상업 조건이 붙은 구성 요소가 들어 있지 않다.
