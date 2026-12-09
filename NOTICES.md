# 오픈소스 고지 (Third-party notices)

DeepFence 파일럿 데모는 아래 오픈소스 소프트웨어, 모델 가중치, 글꼴, 이미지를 그대로 또는 형식만 바꿔 포함해요.
각 라이선스 원문은 함께 들어 있는 파일이나 아래 링크에서 볼 수 있어요.

| 구성 요소 | 들어 있는 곳 | 라이선스 | 저작권자 |
|---|---|---|---|
| face-api (`@vladmandic/face-api` 1.7.15) | `assets/vendor/face-api.esm.js` | MIT (`assets/vendor/face-api.LICENSE.txt`) | Vladimir Mandic |
| TensorFlow.js (face-api 번들에 포함) | `assets/vendor/face-api.esm.js` | Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0) | Google LLC |
| 얼굴 검출(SSD MobileNet v1, Tiny Face Detector), 68점 특징점, 얼굴 인식 모델 가중치 (face-api 배포본) | `assets/models/face/` | face-api 배포 조건(MIT)을 따름 | 각 모델 작성자 |
| MesoNet (Meso4, MesoInception4) 구조와 가중치 4종 (DF, Face2Face) | `assets/models/meso/` (원본 Keras `.h5`를 float32 `.bin`으로 변환, 구조는 `assets/js/ml/meso.js`로 다시 구현) | Apache License 2.0 (`assets/models/meso/MesoNet.LICENSE.txt`, NOTICE: `assets/models/meso/MesoNet.NOTICE.txt`) | Darius Afchar, Vincent Nozick, National Institute of Informatics 외 |
| TAESD, TAESDXL, TAEF1 인코더/디코더 가중치 | `assets/models/tae/` (원본 `.pth`를 float16 `.bin`으로 변환) | MIT (`assets/models/tae/TAESD.LICENSE.txt`) | Ollin Boer Bohan |
| jsPDF 3 | `assets/vendor/jspdf.umd.min.js` | MIT (`assets/vendor/jspdf.LICENSE.txt`) | James Hall, yWorks GmbH |
| JSZip 3 | `assets/vendor/jszip.min.js` | MIT 또는 GPLv3 중 MIT 선택 (`assets/vendor/jszip.LICENSE.txt`) | Stuart Knightley 외 |
| QR Code Generator for JavaScript | `assets/vendor/qrcode.js` | MIT (`assets/vendor/qrcode.LICENSE.txt`) | Kazuhiko Arase |
| Pretendard Variable (서브셋, 이름을 'DF Sans'로 바꿈) | `assets/fonts/df-sans.woff2` | SIL Open Font License 1.1 (`assets/fonts/DF-Sans-OFL.txt`) | Kil Hyung-jin (Reserved Font Name: Pretendard) |
| Hahmlet (서브셋) | `assets/fonts/hahmlet.woff2` | SIL Open Font License 1.1 (`assets/fonts/Hahmlet-OFL.txt`) | The Hahmlet Project Authors |
| 예시 사진 coffee (scikit-image 예제 데이터) | `assets/img/sample-coffee.jpg` | CC0 1.0 | Rachel Michetti |

- QR Code는 DENSO WAVE INCORPORATED의 등록 상표예요.
- Pretendard는 예약 글꼴 이름이 있는 글꼴이라, 웹용으로 글자 수를 줄인 파일의 이름을 'DF Sans'로 바꿔 배포해요. 원본: https://github.com/orioncactus/pretendard
- Hahmlet 원본: https://github.com/hyper-type/hahmlet
- MesoNet 원본: https://github.com/DariusAf/MesoNet. 바꾼 점: 가중치 파일 형식을 브라우저용으로 바꾸고, 추론 코드를 tf.js로 새로 짰어요. 학습된 값은 바꾸지 않았어요.
- MesoNet NOTICE 원문:

```
Apache Mesonet - Facial Video Forgery Detection Network
Copyright 2018 The Apache Software Foundation
Copyright 2018, Darius Afchar, École des Ponts Paristech (France) 
Copyright 2018, Vincent Nozick, JFLI (UMI-3527, Japan) and UPEM-LIGM (UMR-8049, France)
Copyright 2018, National Institute of Informatics
All rights reserved.

This product includes software developed at
The Apache Software Foundation (http://www.apache.org/).
```
- SIL Open Font License 1.1 전문: https://openfontlicense.org/open-font-license-official-text/

## 참고만 한 연구 (코드는 포함하지 않음)

- IT-RAP: Image Transformation-Robust Adversarial Perturbation, https://github.com/sweetburble/IT-RAP
  저장소에 라이선스가 없어서 코드를 가져오지 않았어요. 공간+주파수 영역 섭동과 이미지 변환 강건성이라는 아이디어만 참고해 브라우저용으로 새로 구현했어요.
- PhotoGuard (Salman et al., ICML 2023), Fawkes (Shan et al., USENIX Security 2020), Anti-DreamBooth (Van Le et al., ICCV 2023), EOT (Athalye et al., ICML 2018), 개선 확산 스펙트럼 워터마킹 (Malvar and Florêncio, 2003)
- MesoNet 논문: Afchar et al., WIFS 2018 (arXiv:1809.00888)

## 그 밖의 파일

로고(`assets/img/logo.png`, `mark.png`, `wordmark.png`, `tagline.png`)와 이 저장소의 HTML, CSS, JavaScript(`assets/js/`)는 DeepFence 프로젝트가 만들었어요.
