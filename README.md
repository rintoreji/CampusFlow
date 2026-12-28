# CampusFlow

CampusFlow is a web app for reporting water and electricity waste on campus. Students and staff can use it to report issues like leaking taps, overflowing tanks, or lights and fans left on in empty classrooms. Each report includes a category, location, and description so maintenance staff know where to look and what to check.

Every report gets an ID that can be used to find it later. Maintenance staff can mark a report as **Submitted**, **In progress**, or **Resolved**, and leave a note about what they did. Anyone using the app can see the update and its timestamp in the report history.

The dashboard shows how many water and electricity issues have been reported and how many have been resolved. Reports are saved in a local SQLite database, so they’re still there after the app restarts. CampusFlow also supports light and dark mode.

## How to run

1. Make sure **Python 3** is installed.
2. Open the CampusFlow folder and double-click **Start CampusFlow.cmd**.
3. CampusFlow will open in your browser. If it doesn’t, copy the address shown in the launcher window into your browser. Keep the launcher open while using the app.

To update a report, open **Maintenance admin** and sign in with username `admin` and password `password`.
