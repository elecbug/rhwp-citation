# rhwp-citation

한컴 한글이나 [rhwp](https://github.com/edwardkim/rhwp)에서 작성한 초고의 인용 명령을 **편집 가능한 일반 텍스트**로 바꿉니다. 본문과 참고문헌을 한 번에 조판해 같은 형식의 새 파일에 저장합니다. 기본 제공 양식은 한글 플러그인이나 LaTeX 설치 없이 사용할 수 있습니다.

~~~text
논문.hwp + refs/paper.bib → 논문.compiled.hwp
~~~

## 한글에서 작성하기

1. 평소 사용하던 논문 양식을 열고 본문에 인용 명령을 입력합니다.
2. 참고문헌 제목을 원하는 형식으로 쓰고 **다음 문단에** `\references{refs/paper.bib}`를 한 번만 적습니다. Enter로 문단을 나누세요.
3. 암호 없는 HWP 5 또는 HWPX로 저장합니다. [한컴 한글의 다른 이름으로 저장하기](https://help.hancom.com/docs/ko-KR/mergedProjects/hoffice_hwp/topics/hancomoffice/hwp/file/save_as/save_as.htm)에서 두 형식을 선택할 수 있습니다.
4. Citation Studio에서 바로 조판 결과를 보거나, 아래 CLI나 웹 미리보기에서 컴파일합니다. 중간본을 한글에서 열어 교정하거나 PDF로 저장할 수 있습니다.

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

## rhwp Citation Studio에서 바로 보기

[Windows용 Citation Studio](studio/README.md)는 rhwp Studio가 포함된 독립 편집기입니다. `rhwp-citation-studio-win64-<엔진 번호>.zip` 전체를 새 폴더에 풀고 그 안의 `rhwp-citation-studio.exe`를 실행하세요. 왼쪽 위에 같은 엔진 번호가 표시됩니다. **원고 열기**로 HWP·HWPX를 열면 `\references{refs/paper.bib}`에 적힌 상대 경로의 서지를 읽어 `\cite{김2024}`를 `[1]`로 보여줍니다.

- **미리보기**에서 인용 번호를 누르면 **나란히** 화면에서 원본의 해당 키가 선택됩니다. 원고를 편집하거나 서지 파일과 양식을 바꾸면 미리보기가 갱신됩니다.
- **원본 편집**과 **나란히**에서 기본으로 켜지는 **키 접기**는 긴 `\cite{…}`를 초록색 `[1]` 너비로 배치합니다. `[1+]`는 여러 문헌을 함께 인용했다는 뜻입니다. 번호를 누르면 원래 명령을 확인하고, 키 접기를 끄면 직접 편집할 수 있습니다.
- **원본·미리보기·서지 사이 경계선**을 끌어 각 화면의 너비를 바꾸세요. 두 번 클릭하면 해당 경계선이 기본 위치로 돌아갑니다. 화면 설정은 다음 실행에도 유지됩니다.
- **원본 저장**(Ctrl+S)은 편집한 원고에 인용 키를 남깁니다. **조판본 저장**(Ctrl+Shift+S)은 화면과 같은 인용과 참고문헌을 일반 글자로 넣은 `.compiled.hwp` 또는 `.compiled.hwpx`를 저장합니다.
- 원래 한글 수식 글꼴이 없으면 동봉된 Latin Modern Math로 지원하는 기호를 표시합니다. 원본 편집과 미리보기는 그림을 포함한 다단 본문을 같은 엔진으로 조판합니다.
- 소스에서 [Windows ZIP을 만들려면](studio/README.md#소스에서-빌드하기) Node.js 22.18 이상과 Git을 준비하고 `npm ci` 후 `npm run studio:build`를 실행하세요. 처음에는 엔진 컴파일에 수 분이 걸립니다. 완성된 ZIP은 `studio/out/`에 있습니다. `npm run studio`는 편집기를 실행하고 창을 닫을 때까지 기다립니다.

## Windows에서 인용 키 바로 넣기

[Windows용 검색 도우미](desktop/README.md)는 한글과 함께 실행하는 x64 프로그램입니다. `rhwp-cite-win64.zip`을 풀고 `rhwp-cite.exe`를 실행해 UTF-8 `.bib`을 한 번 선택하세요. 한글의 일반 본문에서 **Ctrl+Alt+C**를 누르고 저자, 제목, 연도, 키 또는 DOI를 검색한 다음 Enter를 누르면 `\cite{키}`가 들어갑니다.

**본문에서 바로 자동완성**하려면 도우미를 Esc로 숨기고 **Ctrl+Alt+Shift+C**를 누르세요. `\cite{}`가 들어가며 커서가 중괄호 안에 놓입니다. 그 자리에서 같은 단축키를 한 번 더 누르면 전체 키가, `lee`를 먼저 입력하고 누르면 `lee`로 시작하는 키만 나타납니다. **↑↓**로 이동한 뒤 **Enter**를 누르거나 원하는 항목을 클릭하세요. **Esc**로 취소합니다. [자동완성 단축키 설정과 사용 조건](desktop/README.md#본문에서-키-자동완성)을 확인하세요.

기존 **Ctrl+Alt+C** 검색창에서는 다음 기능을 사용할 수 있습니다.

- **Ctrl+Space**로 여러 편을 순서대로 고릅니다. 한 편만 선택했을 때 **Ctrl+L**로 쪽 번호를 넣습니다.
- **Ctrl+1**은 `\cite`, **Ctrl+2**는 키만, **Ctrl+3**은 `\references` 표지입니다. 표지의 파일 경로는 원고 폴더 기준입니다.
- **Shift+Enter**로 복사만 할 수 있습니다. 자동 삽입은 한글(`Hwp.exe`)에서 단축키로 연 경우에만 시도합니다. [창 전환](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setforegroundwindow)이나 [권한 차이](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput)로 자동 삽입이 안 되면 원하는 위치에서 Ctrl+V를 사용하세요. 이전 클립보드 내용은 대체됩니다.
- **Esc**로 알림 영역에 숨기고 **Ctrl+Q**로 종료합니다. 도우미는 서지를 로컬에서 읽습니다. 중간본은 저장한 원고로 아래 CLI나 웹 미리보기에서 만듭니다.

## 바로 실행하기

Node.js 22.18 이상에서 저장소 루트로 이동해 실행합니다. 예제 [HWP](examples/paper.hwp), [HWPX](examples/paper.hwpx), [TXT](examples/paper.txt), [서지 파일](examples/refs/paper.bib)이 포함되어 있습니다.

~~~sh
npm ci
npm run cite -- examples/paper.hwp
npm run cite -- examples/paper.hwpx --style apa
~~~

첫 명령으로 의존성을 설치하고 나면 컴파일에 인터넷 연결이 필요 없습니다. 예제의 출력은 `examples/paper.compiled.hwp`와 `examples/paper.compiled.hwpx`입니다.

### 본문 인용과 참고문헌 양식 고르기

초고의 `\cite{키}`와 `\references{경로.bib}`는 그대로 두고 실행할 때 양식을 고릅니다. `--style`은 두 곳에 공통으로 적용됩니다. `--citation-style`과 `--bibliography-style`은 옵션 순서와 무관하게 지정한 쪽에 우선 적용됩니다. 공통 양식을 생략하면 `numeric`이 기본입니다.

~~~sh
# 사용 가능한 이름과 본문 예시 확인
npm run --silent cite -- --list-styles

# 본문과 참고문헌에 모두 IEEE 적용
npm run cite -- examples/paper.hwp --style ieee -o paper.ieee.hwp

# 본문은 IEEE, 참고문헌은 APA 7 형식으로 작성
npm run cite -- examples/paper.hwpx --citation-style ieee --bibliography-style apa -o paper.ieee-apa.hwpx

# APA 7을 기본으로 두고 본문만 Chicago 저자·연도형으로 변경
npm run --silent cite -- examples/paper.txt --style apa --citation-style chicago --stdout
~~~

| 양식 이름 | 예제의 `\cite[12]{lee2025}` | 참고문헌 목록의 기본 형식 |
| --- | --- | --- |
| `numeric` | `[1, 12쪽]` | 기존 숫자형. 대괄호 번호와 Vancouver 서지 |
| `ieee` | `[1, p. 12]` | IEEE. 대괄호 번호, 이름 머리글자와 성, 학술지 권·호·쪽 |
| `vancouver` | `(1, p. 12)` | NLM/Vancouver. `1.` 형식의 번호와 축약형 서지 |
| `apa` | `(Lee & Park, 2025, p. 12)` | APA 7판 |
| `chicago` | `(Lee and Park 2025, 12)` | Chicago 18판 저자·연도형 |
| `harvard` | `(Lee and Park, 2025, p. 12)` | Harvard, Cite Them Right 12판 |
| `mla` | `(Lee and Park 12)` | MLA 9판 |

표는 해당 문헌을 처음으로 인용한 경우입니다. IEEE로 예제 전체를 조판하면 복수 인용은 `[1], [3]`, 쪽 범위는 `[1, pp. 42–43]`이 됩니다. Vancouver는 쪽 지정을 보존하기 위해 이 도구에서 `p.`와 `pp.`를 덧붙입니다.

**서로 다른 양식을 조합할 때** 본문과 목록 중 하나라도 번호를 쓰면 처음 인용한 순서대로 목록을 만듭니다. 목록 자체에 번호가 없으면 본문에 맞춰 `[1]` 또는 `1.`을 붙입니다. 양쪽 모두 번호가 없으면 목록 양식의 정렬을 따릅니다. 저자·연도형 본문의 `2024a`, `2024b` 구분은 같은 문헌의 목록에도 반영합니다. 혼합 양식은 투고처의 개별 규정에 맞출 때 유용합니다. 투고처가 IEEE 전체를 요구하면 `--style ieee`를 쓰세요.

### 양식에 맞는 글자 서식 적용하기

`--fonting`은 기존 `--italic-journal`을 대체합니다. 기본은 꺼짐입니다. 켜면 **본문과 목록 각각의 양식이 지정한 구간**에 한글의 기울임, 굵게 등의 글자 속성을 기록합니다. 글꼴 이름과 크기는 초고의 설정을 따릅니다. TXT, `--stdout`, 웹의 **텍스트** 보기는 평문입니다.

~~~sh
npm run cite -- examples/academic.hwp --style ieee --fonting --compress-citations
npm run cite -- examples/academic.hwpx --citation-style ieee --bibliography-style apa --fonting
~~~

[예제 초고](examples/academic.txt)와 [서지 파일](examples/refs/academic.bib)은 학술지 논문, 학회 발표집, 책의 한 장, 단행본, 미출간 원고, 온라인 자료를 한 문서에 모았습니다. [HWP](examples/academic.hwp)와 [HWPX](examples/academic.hwpx)로 바로 시험할 수 있습니다.

| 선택한 양식 | `--fonting`을 켰을 때 |
| --- | --- |
| IEEE | 학술지명 또는 약칭, 발표집·논문집의 `booktitle`, 단행본 제목을 기울입니다. 출판 상태는 양식에 따라 굵게 표시합니다. |
| APA 7 | 학술지명과 권을 기울이고 호는 그대로 둡니다. 단행본이나 논문집 제목에도 서식을 적용합니다. |
| MLA 9 | 같은 저자의 책을 구별할 때 본문에 들어간 책 제목도 기울입니다. |
| 숫자형·Vancouver | 기본 양식에서 기울이지 않는 학술지명은 그대로 둡니다. `note` 안의 `\emph`처럼 서지에 명시한 강조는 적용합니다. |

IEEE 예제의 학회 논문은 다음처럼 보입니다.

> [2] J. Lee and Y. Park, “Shared bibliographies for small teams,” in *Proceedings of the Symposium on Document Design*, Seoul: Example Press, 2024, pp. 84–91. Best paper award.

### 연속된 번호 묶기

기본은 각 양식의 규칙입니다. `--compress-citations`는 [LaTeX cite 패키지의 숫자 정렬과 압축 방식](https://ctan.org/pkg/cite)을 따라 한 `\cite{...}` 안의 번호를 정렬하고 **연속된 3개 이상**을 범위로 표시합니다. `--no-compress-citations`는 모두 펼칩니다. 다음은 이미 1, 2, 3, 6번을 배정받은 자료를 한 번에 인용한 예입니다.

| 본문 양식 | 양식 기본값 | `--compress-citations` | `--no-compress-citations` |
| --- | --- | --- | --- |
| `numeric` | `[1, 2, 3, 6]` | `[1–3, 6]` | `[1, 2, 3, 6]` |
| `ieee` | `[1], [2], [3], [6]` | `[1]–[3], [6]` | `[1], [2], [3], [6]` |
| `vancouver` | `(1–3,6)` | `(1–3,6)` | `(1,2,3,6)` |

두 번호와 서로 다른 `\cite` 명령은 합치지 않습니다. `\cite[42-43]{book}`의 쪽 범위, 본문의 저자·연도 표기, 참고문헌 목록과 각 번호의 대응도 유지합니다. 본문이 저자형이면 압축 옵션은 적용되지 않습니다.

### 빠진 서지 정보 보완하기

기본 모드에서는 선택한 양식에 나오지 않은 **공개용 서지 정보**를 해당 문헌 끝에 덧붙입니다. 예를 들어 다음 항목을 IEEE로 컴파일하면 `Working paper. Version 2.`가 연도 다음에 붙고, `--fonting`을 켜면 *paper*가 기울어집니다.

~~~bibtex
@unpublished{draft,
  author   = {Han, Sujin},
  title    = {The language of references},
  year     = {2026},
  note     = {Working \emph{paper}},
  addendum = {Version 2}
}
~~~

- `note`, `addendum`, `howpublished`, `organization`, `school`, `institution`, 행사명·장소, 총서명·장·쪽, 출판 상태, 판본 버전과 논문 번호를 보완합니다.
- `eprint`와 `archivePrefix`·`primaryClass`, DOI, URL, 열람일, ISBN, ISSN, PMID, PMCID도 확인합니다. 이미 인쇄된 값과 대조해 중복을 줄입니다. `@string`, `#` 연결과 `crossref`로 받은 정보도 처리합니다.
- DOI나 URL에 ISBN·ISSN 문자열이 들어가더라도 출판 식별자는 독립적으로 보완합니다. 보고서·학위논문의 기본 장르는 읽을 수 있는 명칭으로 표시합니다. 저자나 편집자 목록 끝의 [`and others`](https://dk.archive.ubuntu.com/pub/pub/mirrors/ctan/biblio/bibtex/base/btxdoc.pdf#page=12)는 `et al.`로 처리합니다. 저자 전체를 아는 경우에는 모두 적어야 양식별 생략 규칙이 정확히 적용됩니다.
- `note`는 공개됩니다. 개인 메모는 `annote` 등에 두세요. `annote`, `abstract`, `keywords`와 `file`은 자동으로 덧붙이지 않습니다. [BibTeXing의 필드 설명](https://mirrors.ibiblio.org/CTAN/biblio/bibtex/base/btxdoc.pdf#page=8)을 참고하세요.
- 투고처가 정한 CSL 양식에서 생략한 항목을 보완하지 않으려면 `--strict-csl`을 지정합니다. 숫자형 본문이나 혼합 양식의 번호 규칙, `--fonting`과 압축 설정은 유지됩니다.

### 설치된 BibTeX 양식으로 목록 만들기

투고처가 특정 고전 BibTeX 양식을 지정했다면 CLI의 `--bst`를 사용하세요. 이 옵션을 쓸 때만 `PATH`에서 실행할 수 있는 `bibtex`와 해당 양식 파일이 필요합니다. [BibTeX](https://ctan.org/pkg/bibtex)가 만든 `.bbl`의 문헌 순서와 필드 선택을 사용합니다. 별도의 서지 보완은 하지 않습니다.

~~~sh
npm run cite -- examples/academic.hwp --style ieee --bst IEEEtran --fonting --compress-citations -o example.IEEEtran.hwp
npm run cite -- examples/academic.hwp --style ieee --bst ieeetr --fonting --compress-citations -o example.ieeetr.hwp
npm run cite -- examples/academic.hwpx --bst plain --fonting -o example.plain.hwpx
~~~

`plain`과 `abbrv`는 문헌을 정렬하고 `unsrt`, `ieeetr`, [`IEEEtran`](https://ctan.org/pkg/ieeetran), [`vancouver`](https://ctan.org/pkg/vancouver)는 기본적으로 인용 순서를 따릅니다. 본문 번호와 인용 쪽, 목록 안의 교차 인용은 최종 번호에 맞춰 연결합니다. 이 모드에서는 `numeric`, `ieee`, `vancouver` 본문만 선택할 수 있고 `--bibliography-style`, `--strict-csl`은 함께 쓰지 않습니다.

**투고용 템플릿이 `\bibliographystyle{IEEEtran}`이라면 `--style ieee --bst IEEEtran`을 선택하세요.** 고전 `ieeetr.bst`와 내장 IEEE CSL은 제목의 대소문자, DOI·URL, 주석과 구두점 처리가 다릅니다. BibTeX의 필드 경고는 터미널에 표시됩니다. 저자와 편집자가 다른 책의 한 장에는 `@incollection`에 `title`과 `booktitle`을 나눠 적고, 대소문자를 보존할 약어는 `{GPU}`처럼 중괄호로 보호하세요.

`\emph`, `\textit`, `\textbf`, `\underline`, `\textsuperscript`, `\textsubscript`, 일반적인 악센트와 `\url` 등은 편집 가능한 글자로 변환합니다. 임의의 TeX 매크로 실행, 사용자 정의 `.bst`, Biber·[biblatex](https://ctan.org/pkg/biblatex)의 전체 기능, LaTeX의 글꼴·줄바꿈 재현은 지원하지 않습니다.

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
| `-s`, `--style` | 본문과 참고문헌에 공통으로 적용할 양식. 기본값 `numeric` |
| `--citation-style` | 본문 인용만 지정 |
| `--bibliography-style` | 참고문헌 목록만 지정 |
| `--fonting` | HWP·HWPX의 본문과 목록에 양식의 글자 서식을 적용하고 구간 수 표시 |
| `--compress-citations` | 한 인용 안에서 연속된 번호 3개 이상을 범위로 묶기 |
| `--no-compress-citations` | 번호를 개별 표시. 두 압축 옵션을 모두 생략하면 양식 기본값 사용 |
| `--strict-csl` | `note` 등 양식이 출력하지 않은 필드의 자동 보완 끄기 |
| `--bst` | 로컬 BibTeX의 `plain`, `unsrt`, `abbrv`, `ieeetr`, `IEEEtran`, `vancouver` 중 하나로 번호형 목록 작성 |
| `--list-styles` | 원고 없이 지원 양식과 예시 확인 |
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

**본문 인용**을 선택하면 **참고문헌**도 기본적으로 같은 양식을 따릅니다. 참고문헌에서 양식을 직접 고르면 이후에는 본문을 바꿔도 해당 목록 양식이 유지됩니다. **본문과 동일**을 선택하면 다시 연동됩니다.

**IEEE 예제**를 누르면 글자 서식과 번호 압축을 켠 예시가 열립니다. **번호 압축**, **글자 서식 (fonting)**, **누락된 서지 정보 보완**을 바꿔 **중간본**이나 **나란히** 보기에서 결과를 확인하세요. **기본 예제**는 숫자형과 초기 설정으로 돌아갑니다. `--bst`는 CLI에서만 지원합니다.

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
- 목록의 각 항목은 실제 한글 문단입니다. 목록 표지 문단에 내어쓰기와 줄 간격을 미리 지정하세요. 학회별 글꼴과 국문 표기 규칙은 최종 교정 단계에서 확인하세요.
- CLI와 웹은 [rhwp v0.9.2](https://github.com/edwardkim/rhwp/tree/v0.9.2)를, Citation Studio는 [고정한 rhwp 소스](https://github.com/edwardkim/rhwp/tree/f585f7f4fae0d212b25858671fc8475d0bb698b9)에 [수식 및 다단 보정](studio/patches)을 적용한 엔진을 사용합니다. 내보내기 손실 보고를 확인하고 중간본을 다시 읽어 전체 일반 본문을 비교합니다. 원본의 모든 개체와 상용 한글에서의 쪽 배치까지 검증하는 절차는 아닙니다. 미리보기 이미지에는 초고 화면이 남을 수 있습니다.

## 개발

~~~sh
npm test
npm run build
~~~

`bibtex`와 네 가지 기본 `.bst` 파일이 설치된 환경에서는 `npm run test:bibtex`로 실제 BibTeX를 호출해 목록 순서, 쪽 인용과 한글 저장 결과를 추가 검증합니다.

### LuaLaTeX로 대조하기

~~~sh
npm run test:latex
npm run test:latex -- --bib .tmp/references.bib --out .tmp/latex-audit
~~~

[대조 테스트](test/latex/audit.ts)는 기본 예제와 [표준 문헌 유형](test/fixtures/standard.bib) 25편 또는 직접 고른 서지를 모두 조판합니다. 기본 출력 폴더는 `.tmp/latex-fixtures`이고, `--bib`을 사용하면 `.tmp/latex-audit`입니다. `index.html`에서 인용 키별 결과, 실제 PDF, 경고와 필드 보완 전후를 확인할 수 있습니다. 원본과 같은 폴더에 결과를 공개할 때는 서지 내용이 보고서에도 들어간다는 점을 유의하세요.

같은 `.bst` 6종은 문헌 키와 순서, 본문 번호, 정규화한 PDF 텍스트, 라틴 문자·숫자의 기울임과 굵게 표시를 대조합니다. 내장 7종은 가장 가까운 LaTeX 양식과 나란히 표시합니다. 양식의 판본과 필드 선택 차이는 별도로 확인하세요. 두 경우 모두 HWP와 HWPX 중간본을 다시 읽어 본문과 글자 서식 구간을 검사합니다.

이 테스트에서만 실제 LaTeX 문서를 실행하므로 신뢰하는 서지를 사용하세요. LuaLaTeX, BibTeX, Biber, Poppler(`pdftotext`, `pdftohtml`), Noto Serif CJK KR 글꼴이 필요합니다. TeX Live에 `luatexko`, `babel` 영어, `fontspec`, `geometry`, `url`, `csquotes`, `hyperref`, 위 6개 `.bst`, [harvard](https://ctan.org/pkg/harvard)의 `agsm`, [biblatex-apa](https://ctan.org/pkg/biblatex-apa), [biblatex-chicago](https://ctan.org/pkg/biblatex-chicago), [biblatex-mla](https://ctan.org/pkg/biblatex-mla)를 설치합니다.

### Windows 도우미 빌드

[Node.js](https://nodejs.org/) 22.18 이상과 npm이 있으면 프로젝트 루트에서 한 명령으로 Windows x64 배포본을 만들 수 있습니다.

~~~sh
npm run desktop:build
~~~

**도구만 미리 받으려면** `npm run desktop:setup`을 실행하세요. `desktop:build`도 같은 [준비 절차](desktop/setup.ts)를 자동으로 실행합니다. 첫 실행에는 인터넷이 필요합니다.

1. 누락된 npm 패키지를 설치합니다. 처음 받은 프로젝트에서는 `npm ci`를 실행합니다.
2. Windows x64용 `gcc`, `g++`, `windres`를 찾습니다. 세 도구가 준비돼 있지 않으면 [xPack MinGW-w64 GCC 15.2.0-2](https://github.com/xpack-dev-tools/mingw-w64-gcc-xpack/releases/tag/v15.2.0-2)를 받습니다. Windows x64에서는 약 364 MiB를 다운로드하므로 압축 해제까지 약 2 GiB의 여유 공간을 권장합니다.
3. [QuickJS](https://bellard.org/quickjs/) 소스를 준비합니다. MinGW-w64와 QuickJS는 SHA-256 검증 후 `desktop/build/`에 풀고 재사용합니다. 별도 압축 프로그램, 관리자 권한, 시스템 PATH 변경이 필요 없습니다.

자동 다운로드는 Windows x64, Linux와 macOS의 x64·ARM64에서 지원합니다. 기존 도구를 직접 선택하려면 `MINGW_PREFIX`에 `x86_64-w64-mingw32-` 같은 실행 파일 접두사를 지정하세요. 경로도 포함할 수 있습니다. 직접 지정한 도구가 동작하지 않으면 설정을 확인할 수 있도록 빌드를 중단합니다.

[빌드 결과](desktop/build.mjs)는 `desktop/out/rhwp-cite-win64.zip`입니다. CLI와 같은 BibTeX 파서와 명령 생성 코드를 포함한 실행 파일, 사용 설명서, 라이선스, 예제 서지가 들어 있습니다. 도우미를 실행할 때는 인터넷이나 별도 런타임이 필요 없습니다.

### 코드 구성

`src/markers.ts`에서 명령을 읽고 `src/bibtex.ts`에서 [Citation.js](https://github.com/citation-js/citation-js)로 서지를 해석합니다. `src/bibliography.ts`에서 [citeproc-js](https://citeproc-js.readthedocs.io/en/latest/running.html)로 본문과 목록을 계산합니다. [CSL 양식의 출처와 라이선스](styles/README.md)를 확인할 수 있습니다.

`src/supplements.ts`가 누락된 정보를 보완하고 `src/fonting.ts`가 글자 서식 구간을 계산합니다. `src/compiler.ts`의 교체 계획을 `src/hwp.ts`가 한글 문서에 적용하고 저장 후 본문과 서식을 대조합니다. CLI와 브라우저가 이 코드를 공유합니다. `src/bibtex-cli.ts`는 로컬 BibTeX를 호출하는 CLI 전용 모듈입니다. 예제 파일은 `node examples/generate.ts`와 `node examples/generate.ts academic`으로 다시 만들 수 있습니다.
