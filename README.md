# rhwp-citation

한컴 한글이나 [rhwp](https://github.com/edwardkim/rhwp)에서 작성한 초고의 인용 명령을 **편집 가능한 일반 텍스트**로 바꿉니다. 본문과 참고문헌을 한 번에 조판해 같은 형식의 새 파일에 저장합니다. 한글 플러그인이나 LaTeX 설치는 필요 없습니다.

~~~text
논문.hwp + refs/paper.bib → 논문.compiled.hwp
~~~

## 한글에서 작성하기

1. 평소 사용하던 논문 양식을 열고 본문에 인용 명령을 입력합니다.
2. 참고문헌 제목을 원하는 형식으로 쓰고 **다음 문단에** `\references{refs/paper.bib}`를 한 번만 적습니다. Enter로 문단을 나누세요.
3. 암호 없는 HWP 5 또는 HWPX로 저장합니다. [한컴 한글의 다른 이름으로 저장하기](https://help.hancom.com/docs/ko-KR/mergedProjects/hoffice_hwp/topics/hancomoffice/hwp/file/save_as/save_as.htm)에서 두 형식을 선택할 수 있습니다.
4. 아래 CLI나 웹 미리보기에서 컴파일합니다. 중간본을 한글에서 열어 교정하거나 PDF로 저장할 수 있습니다.

~~~text
기존 연구를 검토했다 \cite{김2024}.
해당 대목은 두 쪽에 걸친다 \cite[42-43]{김2024}.

참고문헌
\references{refs/paper.bib}

부록
~~~

초고가 있는 폴더에 `refs` 폴더를 만들고 그 안에 UTF-8로 저장한 `paper.bib`을 둡니다. 다음은 가상의 문헌입니다.

~~~bibtex
@article{김2024,
  author  = {김연구},
  title   = {한국어 학술 문서의 인용 방식},
  journal = {문서연구},
  year    = {2024},
  volume  = {8},
  pages   = {37--55}
}
~~~

숫자형으로 컴파일한 중간본은 다음과 같습니다.

~~~text
기존 연구를 검토했다 [1].
해당 대목은 두 쪽에 걸친다 [1, 42–43쪽].

참고문헌
[1] 김연구. 한국어 학술 문서의 인용 방식. 문서연구. 2024;8:37–55.

부록
~~~

**재컴파일은 항상 명령이 있는 초고에서** 진행합니다. 중간본은 .bib 없이 읽고 편집할 수 있고, 중간본에서 따로 한 수정은 초고로 돌아가지 않습니다.

## 바로 실행하기

Node.js 22.18 이상에서 저장소 루트로 이동해 실행합니다. 예제 [HWP](examples/paper.hwp), [HWPX](examples/paper.hwpx), [TXT](examples/paper.txt), [서지 파일](examples/refs/paper.bib)이 포함되어 있습니다.

~~~sh
npm ci
npm run cite -- examples/paper.hwp
npm run cite -- examples/paper.hwpx --style apa
~~~

첫 명령으로 의존성을 설치하고 나면 컴파일에 인터넷 연결이 필요 없습니다. 예제의 출력은 `examples/paper.compiled.hwp`와 `examples/paper.compiled.hwpx`입니다.

### CLI

~~~sh
npm run cite -- 원고.hwp --check
npm run cite -- 원고.hwp -o 중간본.hwp
npm run cite -- 원고.hwp -o 중간본.hwp --force
npm run cite -- 원고.hwp --bib ../공유서지/연구.bib
npm run --silent cite -- 원고.hwp --stdout
~~~

| 옵션 | 동작 |
| --- | --- |
| `--style numeric` | 기본값. 본문 첫 인용 순으로 대괄호 번호를 매기고 Vancouver 기반 서지를 출력 |
| `--style apa` | APA 기반 저자·연도 표기, 목록 정렬과 동년 논문 a/b 구분 |
| `--check` | 파일을 쓰지 않고 컴파일과 검증까지 수행 |
| `--stdout` | 표와 각주를 제외한 일반 본문을 평문으로 출력 |
| `-o`, `--output` | 초고와 같은 확장자로 중간본 경로 지정 |
| `-f`, `--force` | 기존 중간본 교체 허용. 입력 초고는 덮어쓸 수 없음 |
| `--bib` | 원고의 경로 대신 사용할 .bib을 명시. 목록 위치는 여전히 원고의 명령으로 결정 |

본문 경로는 **초고 파일이 있는 폴더 기준**입니다. 하위 폴더와 공백이 들어간 파일명도 가능합니다. 원고 폴더 밖의 서지는 `--bib`으로 지정합니다. CLI 옵션의 상대경로는 실행한 폴더 기준입니다. 원격 URL은 가져오지 않습니다. UTF-8 TXT 초고도 같은 문법으로 처리합니다.

### 웹 미리보기

~~~sh
npm run dev
~~~

터미널에 표시된 로컬 주소를 엽니다. 초고와 .bib을 함께 끌어다 놓거나 각각 선택하세요. 브라우저는 원고에 적힌 경로로 로컬 파일에 접근할 수 없으므로 **직접 선택한 .bib의 파일명**을 확인합니다. 문헌을 검색하고 클릭하면 `\cite{키}`가 복사됩니다. 초고와 중간본을 비교한 뒤 **중간본 저장**을 누르세요. 파일은 브라우저 안에서 처리합니다.

## 문법과 범위

| 초고에서 입력 | 처리 방식 |
| --- | --- |
| `\cite{김2024}` | .bib 키로 인용. 대소문자 구분 |
| `\cite{한국어 학술 문서의 인용 방식}` | 같은 키가 없으면 정확히 일치하는 제목 한 개를 찾음 |
| `\cite{김2024,lee2025}` | 여러 문헌을 한 번에 인용 |
| `\cite[42]{김2024}` | 단일 문헌의 인용 쪽 지정. `42-43` 같은 범위도 가능 |
| `\references{refs/paper.bib}` | 이 도구의 목록 명령. 한 문단에 단독으로 입력 |

- 제목 변경, 동명 논문, 쉼표가 들어간 제목에는 고정 키를 권장합니다. 같은 문헌은 여러 번 인용해도 목록에 한 번만 들어갑니다. 인용하지 않은 항목은 제외됩니다.
- 각 명령은 한 문단 안에 있어야 합니다. 자동 줄바꿈은 괜찮습니다. 실제 원화 기호 `₩`, `￦`로 시작해도 인식합니다. 역슬래시를 두 번 쓰면 명령을 원문 그대로 남깁니다.
- 현재는 **일반 본문**만 조판합니다. 표·글상자·각주·미주·머리말·꼬리말·필드 안에 명령을 넣지 마세요. 누락된 키, 모호한 제목, 중복된 키, 잘못된 목록 표지, 감지된 미지원 영역의 명령 등은 저장 전에 오류로 알립니다.
- 목록의 각 항목은 실제 한글 문단입니다. 목록 표지 문단에 내어쓰기와 줄 간격을 미리 지정하세요. CSL을 일반 텍스트로 출력하므로 학술지명 이탤릭 등 글자 장식과 학회별 국문 규칙은 최종 교정 단계에서 확인하세요.
- [rhwp의 문서 엔진](https://github.com/edwardkim/rhwp/tree/v0.9.2)으로 열고 저장합니다. 내보내기 손실 보고를 확인하고 중간본을 다시 읽어 전체 일반 본문을 비교합니다. 원본의 모든 개체와 상용 한글에서의 쪽 배치까지 검증하는 절차는 아닙니다. 미리보기 이미지에는 초고 화면이 남을 수 있습니다.

## 개발

~~~sh
npm test
npm run build
~~~

`src/markers.ts`에서 명령을 읽고, `src/bibliography.ts`에서 [Citation.js](https://github.com/citation-js/citation-js)와 [citeproc-js](https://citeproc-js.readthedocs.io/en/latest/running.html)로 인용과 목록을 함께 계산합니다. `src/compiler.ts`의 교체 계획을 `src/hwp.ts`가 한글 문서에 적용합니다. CLI와 브라우저가 이 코드를 공유합니다. 예제 파일은 `node examples/generate.ts`로 다시 만들 수 있습니다.
