# for-kp — Login Diagrams

Two login flow diagrams (an activity diagram and a sequence diagram) copied from the images that were sent.

## 1. Activity Diagram — Login

```mermaid
flowchart TB
    subgraph CUSTOMER["Customer / Admin"]
        direction TB
        start(( )):::terminal
        openLogin("Open the<br/>/login page")
        method{"Sign-in<br/>method?"}
        enterCreds("Enter email &<br/>password")
        err("Show the<br/>error message")
        menu("Show the<br/>Admin Console menu")
    end

    subgraph SYSTEM["System — Control Plane"]
        direction TB
        verif("Verify the<br/>credentials")
        valid{"Credentials<br/>valid?"}
        join1{" "}
        oauth("Redirect to the<br/>OAuth provider")
        callback("Receive the callback &<br/>create/find the account")
        err2("Back to /login<br/>+ error message")
        session("Create the session & cookie")
        admin{"Platform<br/>admin?"}
        join2{" "}
        redirect("Redirect to returnTo<br/>/ dashboard")
        finish(( )):::terminal
    end

    subgraph IDP["Identity Provider"]
        direction TB
        auth("Authenticate &<br/>approve access")
        approved{"Access<br/>approved?"}
    end

    start --> openLogin --> method
    method -->|"[Email]"| enterCreds
    method -->|"[OAuth: Google / GitHub]"| oauth
    enterCreds --> verif --> valid
    valid -->|"[invalid]"| err
    err --> enterCreds
    valid -->|"[valid]"| join1
    oauth --> auth --> approved
    approved -->|"[Yes]"| callback --> join1
    approved -->|"[denied]"| err2
    join1 --> session --> admin
    admin -->|"[admin]"| menu --> join2
    admin -->|"[not admin]"| join2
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

    A->>WB: open the /login page
    WB->>CP: GET /login
    CP-->>WB: the login page
    WB-->>A: show the login page

    alt [Email & password]
        A->>WB: enter email & password
        WB->>CP: send email & password
        CP->>CP: verify the credentials
    else [OAuth: Google / GitHub]
        A->>WB: choose OAuth sign-in
        WB->>CP: request OAuth sign-in
        CP-->>WB: &lt;&lt;http redirect&gt;&gt;
        WB->>IdP: authorize
        IdP-->>WB: consent form
        WB-->>A: show the consent form
        A->>WB: approve / deny access
        WB->>IdP: send the consent
        IdP-->>WB: &lt;&lt;http redirect&gt;&gt; + code
        WB->>CP: OAuth callback (code / error)
        CP->>IdP: exchange the code for a token
        IdP-->>CP: access token / error
        opt [token valid]
            CP->>CP: create/find the account
        end
    end

    alt [credentials / token valid]
        CP->>CP: create the session & cookie
        CP-->>WB: &lt;&lt;http redirect&gt;&gt; + cookie
        WB->>CP: GET /dashboard
        CP->>CP: check the user role
        opt [platform admin]
            CP->>CP: include the admin menu
        end
        CP-->>WB: the dashboard page
        WB-->>A: show the dashboard
    else [credentials / token invalid]
        CP-->>WB: &lt;&lt;http redirect&gt;&gt; to /login
        WB->>CP: GET /login (error)
        CP-->>WB: the login page + error message
        WB-->>A: show the error message
    end
```
