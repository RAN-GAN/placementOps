package tui

import (
	"fmt"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/textinput"
	"github.com/charmbracelet/bubbles/viewport"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"

	"placement-tracker/internal/db"
	"placement-tracker/internal/models"
)

const (
	ModeNormal = iota
	ModeStatusPicker
	ModeNotesEdit
	ModeSearch
)

var tabCategories = []string{
	"All",
	"Eligible",
	string(models.StatusApplied),
	string(models.StatusOA),
	string(models.StatusInterview),
	string(models.StatusOffer),
	string(models.StatusRejected),
}

type Model struct {
	repo               *db.Repository
	placements         []models.Placement
	filtered           []models.Placement
	cursor             int
	activeTab          int
	metrics            *models.PlacementMetrics
	width              int
	height             int
	viewport           viewport.Model
	textInput          textinput.Model
	mode               int
	statusPickerCursor int
	toastMessage       string
	toastExpiry        time.Time
	searchQuery        string
}

func NewModel(repo *db.Repository) Model {
	ti := textinput.New()
	ti.Placeholder = "Type note and press Enter..."
	ti.CharLimit = 500
	ti.Width = 60

	vp := viewport.New(60, 20)

	m := Model{
		repo:      repo,
		activeTab: 0,
		mode:      ModeNormal,
		textInput: ti,
		viewport:  vp,
	}

	m.refreshData()
	return m
}

func (m *Model) refreshData() {
	all, err := m.repo.ListPlacements("All", "")
	if err == nil {
		m.placements = all
	}

	metrics, err := m.repo.GetMetrics()
	if err == nil {
		m.metrics = metrics
	}

	m.applyFilter()
}

func (m *Model) applyFilter() {
	tab := tabCategories[m.activeTab]
	var res []models.Placement

	for _, p := range m.placements {
		// Tab matching
		tabMatch := false
		if tab == "All" {
			tabMatch = true
		} else if tab == "Eligible" {
			tabMatch = (p.EligibilityVerdict == models.VerdictEligible)
		} else {
			tabMatch = (string(p.Status) == tab)
		}

		if !tabMatch {
			continue
		}

		// Search matching
		if m.searchQuery != "" {
			q := strings.ToLower(m.searchQuery)
			matches := strings.Contains(strings.ToLower(p.CompanyName), q) ||
				strings.Contains(strings.ToLower(p.Role), q) ||
				strings.Contains(strings.ToLower(p.CTC), q)
			if !matches {
				continue
			}
		}

		res = append(res, p)
	}

	m.filtered = res
	if m.cursor >= len(m.filtered) {
		m.cursor = max(0, len(m.filtered)-1)
	}
	m.updateViewportContent()
}

func (m *Model) updateViewportContent() {
	if len(m.filtered) == 0 {
		m.viewport.SetContent("\n  No placement notices found matching this filter.\n  Run `agy` and use `/placement <msg>` to evaluate notices!")
		return
	}

	p := m.filtered[m.cursor]
	var b strings.Builder

	// Title Card
	b.WriteString(DetailTitleStyle.Render(fmt.Sprintf("[%03d] %s", p.ReportNumber, p.CompanyName)))
	b.WriteString("\n")
	b.WriteString(fmt.Sprintf("%s · %s · %s\n", ItemRoleStyle.Render(p.Role), p.JobType, p.Tier))
	if p.Location != "" {
		b.WriteString(fmt.Sprintf("📍 %s\n", p.Location))
	}
	b.WriteString(fmt.Sprintf("💰 CTC: %s", ItemCTCStyle.Render(p.CTC)))
	if p.Stipend != "" {
		b.WriteString(fmt.Sprintf(" | Stipend: %s", p.Stipend))
	}
	b.WriteString("\n\n")

	// Status & Verdict Pills
	var verdictBadge string
	switch p.EligibilityVerdict {
	case models.VerdictEligible:
		verdictBadge = BadgeEligible.Render("✓ ELIGIBLE")
	case models.VerdictBorderline:
		verdictBadge = BadgeBorderline.Render("⚠ BORDERLINE")
	default:
		verdictBadge = BadgeIneligible.Render("✗ INELIGIBLE")
	}

	statusBadge := BadgeStatus.Render(string(p.Status))
	b.WriteString(fmt.Sprintf("Status: %s   Eligibility: %s\n", statusBadge, verdictBadge))

	// Eligibility Details
	b.WriteString(SectionHeadingStyle.Render("── Eligibility Breakdown ──\n"))
	b.WriteString(fmt.Sprintf("• Minimum CGPA: %.2f\n", p.MinCGPA))
	if len(p.AllowedBranches) > 0 {
		b.WriteString(fmt.Sprintf("• Allowed Branches: %s\n", strings.Join(p.AllowedBranches, ", ")))
	}
	for _, reason := range p.EligibilityReasons {
		b.WriteString(fmt.Sprintf("• %s\n", reason))
	}

	// Match Score & Skills
	b.WriteString(SectionHeadingStyle.Render(fmt.Sprintf("── Profile Fit (%d%%) ──\n", p.MatchScore)))
	b.WriteString(renderProgressBar(p.MatchScore, 30))
	b.WriteString("\n\n")

	if len(p.MatchingSkills) > 0 {
		b.WriteString("Matching Skills: ")
		for _, s := range p.MatchingSkills {
			b.WriteString(TagStyle.Render(s))
		}
		b.WriteString("\n")
	}

	if len(p.MissingSkills) > 0 {
		b.WriteString("Missing / Gap:   ")
		for _, s := range p.MissingSkills {
			b.WriteString(MissingTagStyle.Render(s))
		}
		b.WriteString("\n")
	}

	// Dates & Deadlines
	b.WriteString(SectionHeadingStyle.Render("── Key Dates & Schedule ──\n"))
	if p.Deadline != "" {
		b.WriteString(fmt.Sprintf("⏰ Application Deadline: %s\n", p.Deadline))
	}
	if p.OADate != "" {
		b.WriteString(fmt.Sprintf("📝 Online Assessment:    %s\n", p.OADate))
	}
	if p.InterviewDate != "" {
		b.WriteString(fmt.Sprintf("💼 Interview Schedule:   %s\n", p.InterviewDate))
	}

	// High Yield Prep
	if len(p.PrepInsights) > 0 {
		b.WriteString(SectionHeadingStyle.Render("── High-Yield Prep Roadmap ──\n"))
		for _, tip := range p.PrepInsights {
			b.WriteString(fmt.Sprintf("💡 %s\n", tip))
		}
	}

	// Application Link
	if p.ApplyURL != "" {
		b.WriteString(SectionHeadingStyle.Render("── Application Link ──\n"))
		b.WriteString(fmt.Sprintf("🔗 %s\n", p.ApplyURL))
		b.WriteString(lipgloss.NewStyle().Foreground(ColorMauve).Render("   (Press 'o' to open link in system browser)\n"))
	}

	// Notes
	b.WriteString(SectionHeadingStyle.Render("── Personal Notes ──\n"))
	if strings.TrimSpace(p.Notes) != "" {
		b.WriteString(p.Notes + "\n")
	} else {
		b.WriteString(lipgloss.NewStyle().Foreground(ColorSubtext).Render("_No personal notes yet. Press 'n' to add notes._\n"))
	}

	m.viewport.SetContent(b.String())
}

func renderProgressBar(percent int, width int) string {
	if percent < 0 {
		percent = 0
	}
	if percent > 100 {
		percent = 100
	}
	filled := (percent * width) / 100
	empty := width - filled

	bar := ProgressBarFull.Render(strings.Repeat("█", filled)) +
		ProgressBarEmpty.Render(strings.Repeat("░", empty))
	return fmt.Sprintf("[%s] %d%%", bar, percent)
}

func (m Model) Init() tea.Cmd {
	return nil
}

func (m Model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	var cmd tea.Cmd

	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width = msg.Width
		m.height = msg.Height
		listWidth := max(35, m.width/3)
		detailWidth := max(40, m.width-listWidth-6)
		detailHeight := max(10, m.height-7)

		m.viewport.Width = detailWidth
		m.viewport.Height = detailHeight
		m.updateViewportContent()

	case tea.KeyMsg:
		switch m.mode {
		case ModeStatusPicker:
			switch msg.String() {
			case "esc", "q":
				m.mode = ModeNormal
			case "up", "k":
				m.statusPickerCursor = max(0, m.statusPickerCursor-1)
			case "down", "j":
				m.statusPickerCursor = min(len(models.ValidStatuses)-1, m.statusPickerCursor+1)
			case "enter":
				newStatus := models.ValidStatuses[m.statusPickerCursor]
				if len(m.filtered) > 0 {
					p := m.filtered[m.cursor]
					_ = m.repo.UpdateStatus(p.ID, newStatus, "Status updated via TUI", "tui")
					m.showToast(fmt.Sprintf("✓ Status updated to %s", newStatus))
					m.refreshData()
				}
				m.mode = ModeNormal
			}
			return m, nil

		case ModeNotesEdit:
			switch msg.String() {
			case "esc":
				m.mode = ModeNormal
			case "enter":
				note := m.textInput.Value()
				if len(m.filtered) > 0 {
					p := m.filtered[m.cursor]
					_ = m.repo.UpdateNotes(p.ID, note)
					m.showToast("✓ Note saved successfully")
					m.refreshData()
				}
				m.mode = ModeNormal
			default:
				m.textInput, cmd = m.textInput.Update(msg)
				return m, cmd
			}
			return m, nil

		case ModeSearch:
			switch msg.String() {
			case "esc":
				m.searchQuery = ""
				m.mode = ModeNormal
				m.applyFilter()
			case "enter":
				m.searchQuery = m.textInput.Value()
				m.mode = ModeNormal
				m.applyFilter()
			default:
				m.textInput, cmd = m.textInput.Update(msg)
				m.searchQuery = m.textInput.Value()
				m.applyFilter()
				return m, cmd
			}
			return m, nil

		case ModeNormal:
			switch msg.String() {
			case "q", "ctrl+c":
				return m, tea.Quit

			case "up", "k":
				if m.cursor > 0 {
					m.cursor--
					m.updateViewportContent()
				}

			case "down", "j":
				if m.cursor < len(m.filtered)-1 {
					m.cursor++
					m.updateViewportContent()
				}

			case "tab":
				m.activeTab = (m.activeTab + 1) % len(tabCategories)
				m.cursor = 0
				m.applyFilter()

			case "shift+tab":
				m.activeTab = (m.activeTab - 1 + len(tabCategories)) % len(tabCategories)
				m.cursor = 0
				m.applyFilter()

			case "1", "2", "3", "4", "5", "6", "7":
				idx := int(msg.Runes[0] - '1')
				if idx >= 0 && idx < len(tabCategories) {
					m.activeTab = idx
					m.cursor = 0
					m.applyFilter()
				}

			case "s":
				if len(m.filtered) > 0 {
					m.mode = ModeStatusPicker
					currStatus := m.filtered[m.cursor].Status
					m.statusPickerCursor = 0
					for i, st := range models.ValidStatuses {
						if st == currStatus {
							m.statusPickerCursor = i
							break
						}
					}
				}

			case "n":
				if len(m.filtered) > 0 {
					m.mode = ModeNotesEdit
					m.textInput.SetValue(m.filtered[m.cursor].Notes)
					m.textInput.Focus()
				}

			case "/":
				m.mode = ModeSearch
				m.textInput.Placeholder = "Search company, role, or CTC..."
				m.textInput.SetValue("")
				m.textInput.Focus()

			case "o":
				if len(m.filtered) > 0 && m.filtered[m.cursor].ApplyURL != "" {
					url := m.filtered[m.cursor].ApplyURL
					err := OpenURL(url)
					if err != nil {
						m.showToast(fmt.Sprintf("Failed to open URL: %v", err))
					} else {
						m.showToast("✓ Opened application link in browser")
					}
				}

			case "d":
				if len(m.filtered) > 0 {
					p := m.filtered[m.cursor]
					_ = m.repo.DeletePlacement(p.ID)
					m.showToast(fmt.Sprintf("✓ Deleted %s placement", p.CompanyName))
					m.refreshData()
				}

			default:
				m.viewport, cmd = m.viewport.Update(msg)
				return m, cmd
			}
		}
	}

	return m, nil
}

func (m *Model) showToast(msg string) {
	m.toastMessage = msg
	m.toastExpiry = time.Now().Add(3 * time.Second)
}

func (m Model) View() string {
	if m.width == 0 {
		return "Initializing Placement Tracker TUI..."
	}

	var b strings.Builder

	// 1. Header
	title := HeaderTitleStyle.Render("🎯 PLACEMENT TRACKER")
	statsStr := "Total: 0 | Applied: 0 | OA: 0 | Interviews: 0 | Offers: 0"
	if m.metrics != nil {
		statsStr = fmt.Sprintf("Total: %d | Eligible: %d | Applied: %d | OA: %d | Interviews: %d | Offers: %d | Avg CTC: %.1f LPA",
			m.metrics.TotalDrives, m.metrics.EligibleCount, m.metrics.AppliedCount,
			m.metrics.OACount, m.metrics.InterviewCount, m.metrics.OfferCount, m.metrics.AvgCTC)
	}
	stats := HeaderStatsStyle.Render(statsStr)
	b.WriteString(title + " " + stats + "\n")

	// 2. Tab Bar
	var tabStrs []string
	for i, cat := range tabCategories {
		tabLabel := fmt.Sprintf("%d: %s", i+1, cat)
		if i == m.activeTab {
			tabStrs = append(tabStrs, TabActiveStyle.Render(tabLabel))
		} else {
			tabStrs = append(tabStrs, TabInactiveStyle.Render(tabLabel))
		}
	}
	b.WriteString(strings.Join(tabStrs, " ") + "\n")

	// 3. Body: Dual-Pane (List on left, Details on right)
	listWidth := max(32, m.width/3)
	detailWidth := max(40, m.width-listWidth-6)
	bodyHeight := max(10, m.height-7)

	// Left Pane (Items List)
	var listItems []string
	if len(m.filtered) == 0 {
		listItems = append(listItems, ItemNormalStyle.Render("\n  No entries found."))
	} else {
		for i, p := range m.filtered {
			card := fmt.Sprintf("[%03d] %s\n%s · %s\n%s · Match: %d%%",
				p.ReportNumber, ItemCompanyStyle.Render(p.CompanyName),
				p.Role, ItemCTCStyle.Render(p.CTC),
				p.Status, p.MatchScore)

			if i == m.cursor {
				listItems = append(listItems, ItemSelectedStyle.Width(listWidth-4).Render("▶ "+card))
			} else {
				listItems = append(listItems, ItemNormalStyle.Width(listWidth-4).Render("  "+card))
			}
		}
	}

	leftView := ListPaneStyle.
		Width(listWidth).
		Height(bodyHeight).
		Render(strings.Join(listItems, "\n"))

	// Right Pane (Detail Viewport)
	rightView := DetailPaneStyle.
		Width(detailWidth).
		Height(bodyHeight).
		Render(m.viewport.View())

	body := lipgloss.JoinHorizontal(lipgloss.Top, leftView, " ", rightView)
	b.WriteString(body + "\n")

	// 4. Modal Overlays
	if m.mode == ModeStatusPicker {
		return m.renderStatusModal()
	} else if m.mode == ModeNotesEdit {
		return m.renderNotesModal()
	} else if m.mode == ModeSearch {
		b.WriteString("\n🔍 " + m.textInput.View() + "\n")
		return b.String()
	}

	// 5. Toast / Feedback Bar
	if time.Now().Before(m.toastExpiry) && m.toastMessage != "" {
		b.WriteString(lipgloss.NewStyle().Bold(true).Foreground(ColorGreen).Render(m.toastMessage) + "\n")
	} else {
		// Footer Help
		footer := fmt.Sprintf("%s %s  %s %s  %s %s  %s %s  %s %s  %s %s  %s %s  %s %s",
			FooterKeyStyle.Render("↑/↓:"), FooterDescStyle.Render("Nav"),
			FooterKeyStyle.Render("Tab/1-7:"), FooterDescStyle.Render("Tabs"),
			FooterKeyStyle.Render("s:"), FooterDescStyle.Render("Status"),
			FooterKeyStyle.Render("o:"), FooterDescStyle.Render("Open URL"),
			FooterKeyStyle.Render("n:"), FooterDescStyle.Render("Note"),
			FooterKeyStyle.Render("/:"), FooterDescStyle.Render("Search"),
			FooterKeyStyle.Render("d:"), FooterDescStyle.Render("Delete"),
			FooterKeyStyle.Render("q:"), FooterDescStyle.Render("Quit"),
		)
		b.WriteString(footer)
	}

	return b.String()
}

func (m Model) renderStatusModal() string {
	var b strings.Builder
	b.WriteString(DetailTitleStyle.Render("── Change Application Status ──\n\n"))
	for i, st := range models.ValidStatuses {
		if i == m.statusPickerCursor {
			b.WriteString(ItemSelectedStyle.Render(fmt.Sprintf("▶ %s", st)) + "\n")
		} else {
			b.WriteString(ItemNormalStyle.Render(fmt.Sprintf("  %s", st)) + "\n")
		}
	}
	b.WriteString("\n" + FooterDescStyle.Render("Use ↑/↓ to choose, Enter to confirm, Esc to cancel"))

	return lipgloss.Place(m.width, m.height, lipgloss.Center, lipgloss.Center,
		ModalBoxStyle.Width(45).Render(b.String()))
}

func (m Model) renderNotesModal() string {
	var b strings.Builder
	b.WriteString(DetailTitleStyle.Render("── Edit Application Notes ──\n\n"))
	b.WriteString(m.textInput.View() + "\n\n")
	b.WriteString(FooterDescStyle.Render("Press Enter to save, Esc to cancel"))

	return lipgloss.Place(m.width, m.height, lipgloss.Center, lipgloss.Center,
		ModalBoxStyle.Width(65).Render(b.String()))
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func max(a, b int) int {
	if a > b {
		return a
	}
	return b
}
