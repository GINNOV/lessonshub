import SwiftUI

struct MainView: View {
    @StateObject private var authManager: AuthenticationManager

    init(restoreSession: Bool = true) {
        _authManager = StateObject(wrappedValue: AuthenticationManager(restoreSession: restoreSession))
    }

    var body: some View {
        if authManager.isRestoringSession {
            ProgressView()
                .task { await authManager.restoreSession() }
        } else if authManager.isAuthenticated {
            NavigationView {
                DashboardView()
                    .environmentObject(authManager)
            }
        } else {
            LoginView()
                .environmentObject(authManager)
        }
    }
}

#Preview {
    MainView(restoreSession: false)
}
