# for-kp — Diagram Login

Dua diagram alur login (activity diagram dan sequence diagram) yang disalin dari gambar yang dikirim.

## 1. Activity Diagram — Login

```mermaid
flowchart TB
    subgraph CUSTOMER["Customer / Admin"]
        direction TB
        start(( )):::terminal
        buka("Buka halaman<br/>/login")
        metode{"Metode<br/>masuk?"}
        isi("Isi email &<br/>password")
        err("Tampilkan<br/>pesan error")
        menu("Tampilkan menu<br/>Admin Console")
    end

    subgraph SISTEM["Sistem — Control Plane"]
        direction TB
        verif("Verifikasi<br/>kredensial")
        valid{"Kredensial<br/>valid?"}
        join1{" "}
        oauth("Alihkan ke<br/>provider OAuth")
        callback("Terima callback &<br/>buat/temukan akun")
        err2("Kembali ke /login<br/>+ pesan error")
        session("Buat sesi & cookie")
        admin{"Admin<br/>platform?"}
        join2{" "}
        redirect("Alihkan ke returnTo<br/>/ dashboard")
        finish(( )):::terminal
    end

    subgraph IDP["Identity Provider"]
        direction TB
        auth("Autentikasi &<br/>setujui akses")
        setuju{"Akses<br/>disetujui?"}
    end

    start --> buka --> metode
    metode -->|"[Email]"| isi
    metode -->|"[OAuth: Google / GitHub]"| oauth
    isi --> verif --> valid
    valid -->|"[tidak valid]"| err
    err --> isi
    valid -->|"[valid]"| join1
    oauth --> auth --> setuju
    setuju -->|"[Ya]"| callback --> join1
    setuju -->|"[ditolak]"| err2
    join1 --> session --> admin
    admin -->|"[admin]"| menu --> join2
    admin -->|"[bukan admin]"| join2
    join2 --> redirect --> finish

    classDef terminal fill:#000,stroke:#000,stroke-width:2px;
```

## 2. Sequence Diagram — `sd Login`

```mermaid
sequenceDiagram
    actor A as Customer / Admin
    participant WB as :WebBrowser
    participant CP as :Control Plane
    participant IdP as :Identity Provider

    A->>WB: buka halaman /login
    WB->>CP: GET /login
    CP-->>WB: halaman login
    WB-->>A: tampilkan halaman login

    alt [Email & password]
        A->>WB: isi email & password
        WB->>CP: kirim email & password
        CP->>CP: verifikasi kredensial
    else [OAuth: Google / GitHub]
        A->>WB: pilih login OAuth
        WB->>CP: minta login OAuth
        CP-->>WB: &lt;&lt;http redirect&gt;&gt;
        WB->>IdP: authorize
        IdP-->>WB: form izin
        WB-->>A: tampilkan form izin
        A->>WB: setujui / tolak akses
        WB->>IdP: kirim persetujuan
        IdP-->>WB: &lt;&lt;http redirect&gt;&gt; + code
        WB->>CP: callback OAuth (code / error)
        CP->>IdP: tukar kode dengan token
        IdP-->>CP: access token / error
        opt [token valid]
            CP->>CP: buat/temukan akun
        end
    end

    alt [kredensial / token valid]
        CP->>CP: buat sesi & cookie
        CP-->>WB: &lt;&lt;http redirect&gt;&gt; + cookie
        WB->>CP: GET /dashboard
        CP->>CP: cek peran pengguna
        opt [admin platform]
            CP->>CP: sertakan menu admin
        end
        CP-->>WB: halaman dashboard
        WB-->>A: tampilkan dashboard
    else [kredensial / token tidak valid]
        CP-->>WB: &lt;&lt;http redirect&gt;&gt; ke /login
        WB->>CP: GET /login (error)
        CP-->>WB: halaman login + pesan error
        WB-->>A: tampilkan pesan error
    end
```
