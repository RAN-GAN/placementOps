package tui

import (
	"github.com/charmbracelet/lipgloss"
)

// Catppuccin Mocha Theme Palette
var (
	ColorBase     = lipgloss.Color("#1e1e2e")
	ColorMantle   = lipgloss.Color("#181825")
	ColorCrust    = lipgloss.Color("#11111b")
	ColorSurface0 = lipgloss.Color("#313244")
	ColorSurface1 = lipgloss.Color("#45475a")
	ColorSurface2 = lipgloss.Color("#585b70")
	ColorOverlay0 = lipgloss.Color("#6c7086")
	ColorText     = lipgloss.Color("#cdd6f4")
	ColorSubtext  = lipgloss.Color("#a6adc8")
	ColorMauve    = lipgloss.Color("#cba6f7")
	ColorPink     = lipgloss.Color("#f5c2e7")
	ColorBlue     = lipgloss.Color("#89b4fa")
	ColorSky      = lipgloss.Color("#89dceb")
	ColorTeal     = lipgloss.Color("#94e2d5")
	ColorGreen    = lipgloss.Color("#a6e3a1")
	ColorYellow   = lipgloss.Color("#f9e2af")
	ColorPeach    = lipgloss.Color("#fab387")
	ColorMaroon   = lipgloss.Color("#eba0ac")
	ColorRed      = lipgloss.Color("#f38ba8")
)

var (
	// App Header & Branding
	HeaderTitleStyle = lipgloss.NewStyle().
				Bold(true).
				Foreground(ColorBase).
				Background(ColorMauve).
				Padding(0, 1)

	HeaderStatsStyle = lipgloss.NewStyle().
				Foreground(ColorSubtext).
				Background(ColorSurface0).
				Padding(0, 1)

	// Tab Bar Styles
	TabActiveStyle = lipgloss.NewStyle().
			Bold(true).
			Foreground(ColorBase).
			Background(ColorBlue).
			Padding(0, 1)

	TabInactiveStyle = lipgloss.NewStyle().
				Foreground(ColorSubtext).
				Background(ColorSurface0).
				Padding(0, 1)

	// List Pane Styles
	ListPaneStyle = lipgloss.NewStyle().
			Border(lipgloss.RoundedBorder()).
			BorderForeground(ColorSurface1).
			Padding(0, 0)

	ItemNormalStyle = lipgloss.NewStyle().
			Padding(0, 1).
			Foreground(ColorText)

	ItemSelectedStyle = lipgloss.NewStyle().
				Bold(true).
				Foreground(ColorText).
				Background(ColorSurface0).
				Border(lipgloss.NormalBorder(), false, false, false, true).
				BorderForeground(ColorMauve).
				Padding(0, 1)

	ItemCompanyStyle = lipgloss.NewStyle().
				Bold(true).
				Foreground(ColorMauve)

	ItemRoleStyle = lipgloss.NewStyle().
			Foreground(ColorSky)

	ItemCTCStyle = lipgloss.NewStyle().
			Bold(true).
			Foreground(ColorGreen)

	// Badges
	BadgeEligible = lipgloss.NewStyle().
			Bold(true).
			Foreground(ColorBase).
			Background(ColorGreen).
			Padding(0, 1)

	BadgeBorderline = lipgloss.NewStyle().
			Bold(true).
			Foreground(ColorBase).
			Background(ColorYellow).
			Padding(0, 1)

	BadgeIneligible = lipgloss.NewStyle().
			Bold(true).
			Foreground(ColorBase).
			Background(ColorRed).
			Padding(0, 1)

	BadgeStatus = lipgloss.NewStyle().
			Bold(true).
			Foreground(ColorBase).
			Background(ColorLavender).
			Padding(0, 1)

	ColorLavender = lipgloss.Color("#b4befe")

	// Detail Viewport Styles
	DetailPaneStyle = lipgloss.NewStyle().
			Border(lipgloss.RoundedBorder()).
			BorderForeground(ColorSurface1).
			Padding(0, 1)

	DetailTitleStyle = lipgloss.NewStyle().
				Bold(true).
				Foreground(ColorMauve).
				MarginBottom(1)

	SectionHeadingStyle = lipgloss.NewStyle().
				Bold(true).
				Foreground(ColorBlue).
				MarginTop(1)

	TagStyle = lipgloss.NewStyle().
			Foreground(ColorText).
			Background(ColorSurface0).
			Padding(0, 1).
			MarginRight(1)

	MissingTagStyle = lipgloss.NewStyle().
			Foreground(ColorRed).
			Background(ColorSurface0).
			Padding(0, 1).
			MarginRight(1)

	ProgressBarFull = lipgloss.NewStyle().
			Foreground(ColorGreen)

	ProgressBarEmpty = lipgloss.NewStyle().
				Foreground(ColorSurface1)

	// Footer Help Bar
	FooterKeyStyle = lipgloss.NewStyle().
			Bold(true).
			Foreground(ColorMauve)

	FooterDescStyle = lipgloss.NewStyle().
			Foreground(ColorSubtext)

	// Modal / Dialog Box
	ModalBoxStyle = lipgloss.NewStyle().
			Border(lipgloss.DoubleBorder()).
			BorderForeground(ColorMauve).
			Background(ColorMantle).
			Padding(1, 2)
)
