using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.InputSystem.UI;
using UnityEngine.UI;

namespace TownGame
{
    /// <summary>根据步行或开车切换按钮，显示车速和交互提示。</summary>
    public class Hud : MonoBehaviour
    {
        public PlayerInteractor player;
        public RectTransform safeArea;
        public GameObject walkControls;
        public GameObject carControls;
        public GameObject interactButton;
        public Text interactLabel;
        public Text speedLabel;

        Rect appliedSafeArea;
        int shownSpeed = -1;

        void Awake()
        {
            if (EventSystem.current == null)
            {
                var go = new GameObject("EventSystem", typeof(EventSystem));
                go.AddComponent<InputSystemUIInputModule>().AssignDefaultActions();
            }
        }

        void LateUpdate()
        {
            ApplySafeArea();

            bool driving = player.Driver.IsDriving;
            if (walkControls.activeSelf == driving) walkControls.SetActive(!driving);
            if (carControls.activeSelf != driving) carControls.SetActive(driving);

            string prompt = player.Prompt;
            if (interactButton.activeSelf != (prompt != null)) interactButton.SetActive(prompt != null);
            if (prompt != null && interactLabel.text != prompt) interactLabel.text = prompt;

            if (!driving) return;
            int kmh = Mathf.RoundToInt(player.Driver.Car.Speed * 3.6f);
            if (kmh == shownSpeed) return; // 数字没变就不生成新字符串
            shownSpeed = kmh;
            speedLabel.text = kmh + " km/h";
        }

        // 避开刘海和圆角
        void ApplySafeArea()
        {
            Rect area = Screen.safeArea;
            if (area == appliedSafeArea || Screen.width == 0 || Screen.height == 0) return;
            appliedSafeArea = area;
            safeArea.anchorMin = new Vector2(area.xMin / Screen.width, area.yMin / Screen.height);
            safeArea.anchorMax = new Vector2(area.xMax / Screen.width, area.yMax / Screen.height);
            safeArea.offsetMin = safeArea.offsetMax = Vector2.zero;
        }
    }
}
